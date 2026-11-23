import type { LogicalGroup, RuleNode, StrategyRules } from '@syldel/trading-shared-types';
import { locateIssue, unrecognisedNodeIssues, withoutServerVerdict } from './strategy-issues.util';
import { toLocalIssuePath } from './strategy-path.util';

function comparison(value: number): RuleNode {
  return {
    type: 'comparison',
    left: { type: 'price', field: 'close' },
    operator: 'GT',
    right: { type: 'number', value },
  };
}

function group(...conditions: RuleNode[]): LogicalGroup {
  return { type: 'logical', operator: 'AND', conditions };
}

const RULES: StrategyRules = {
  long: {
    entry: group(comparison(1), {
      type: 'not',
      condition: {
        type: 'comparison',
        left: {
          type: 'arith',
          operator: 'ADD',
          left: { type: 'indicator', name: 'ema', period: 9 },
          right: { type: 'number', value: 1 },
        },
        operator: 'LT',
        right: { type: 'price', field: 'close' },
      },
    } as RuleNode),
    exit: group(),
  },
};

describe('toLocalIssuePath', () => {
  // Le serveur valide une IExchangeStrategy entière, donc situe depuis
  // `strategy`, et depuis 0.36.0 les règles d'un côté sont ses `signals`.
  it('brings a path inside the signals of a side back to the rules', () => {
    expect(toLocalIssuePath('strategy.long.signals.entry.conditions[0].left')).toBe(
      'rules.long.entry.conditions[0].left',
    );
    expect(toLocalIssuePath('strategy.short.signals.exit')).toBe('rules.short.exit');
  });

  // L'ancienne forme n'existe plus côté serveur : un tel chemin ne désigne
  // rien que l'éditeur puisse viser.
  it('no longer reads the pre-0.36.0 server path', () => {
    expect(toLocalIssuePath('strategy.rules.long.entry')).toBeNull();
  });

  // Une latente ou une protection est hors de l'arbre des règles.
  it('returns null for the latent and protective entries of a side', () => {
    expect(toLocalIssuePath('strategy.long.latent[0].anchor')).toBeNull();
    expect(toLocalIssuePath('strategy.short.protective[1].distance')).toBeNull();
  });

  it('leaves an already-local path alone', () => {
    expect(toLocalIssuePath('rules.short.exit')).toBe('rules.short.exit');
  });

  // Le serveur situe aussi des anomalies hors de l'arbre : l'appelant doit
  // pouvoir se contenter du message plutôt que de viser un nœud au hasard.
  it('returns null for a path that addresses nothing in the tree', () => {
    expect(toLocalIssuePath('strategy.settings.atrPeriod')).toBeNull();
    expect(toLocalIssuePath('expressions[0].operand')).toBeNull();
    expect(toLocalIssuePath('strategy.shortname')).toBeNull();
  });

  it('refuses anything that is not a usable path', () => {
    expect(toLocalIssuePath(undefined)).toBeNull();
    expect(toLocalIssuePath(42)).toBeNull();
    expect(toLocalIssuePath('')).toBeNull();
    expect(toLocalIssuePath('strategy.rules..long')).toBeNull();
  });

  // Seul le chemin des signaux d'un côté, en tête, est traduit.
  it('only strips a leading prefix', () => {
    expect(toLocalIssuePath('rules.long.entry.strategy.x')).toBe('rules.long.entry.strategy.x');
  });
});

describe('locateIssue', () => {
  it('walks up from an operand to the group that contains it', () => {
    expect(locateIssue(RULES, 'strategy.long.signals.entry.conditions[0].left')).toEqual({
      groupPath: 'rules.long.entry',
      nodePath: 'rules.long.entry.conditions[0]',
    });
  });

  // `conditions` est un tableau : le retenir signalerait la liste entière.
  it('never reports the conditions array as the offending line', () => {
    const located = locateIssue(RULES, 'rules.long.entry.conditions[0].right');

    expect(located?.nodePath).toBe('rules.long.entry.conditions[0]');
  });

  it('reports a group that is itself at fault', () => {
    expect(locateIssue(RULES, 'strategy.long.signals.exit')).toEqual({
      groupPath: 'rules.long.exit',
      nodePath: 'rules.long.exit',
    });
  });

  it('stops at the nearest group, not the branch, for a nested condition', () => {
    const located = locateIssue(RULES, 'rules.long.entry.conditions[1].condition.left.left');

    expect(located).toEqual({
      groupPath: 'rules.long.entry',
      nodePath: 'rules.long.entry.conditions[1]',
    });
  });

  // Le verdict serveur peut survivre à une suppression : mieux vaut ne rien
  // désigner que de désigner un voisin.
  it('gives up on a path that no longer matches the tree', () => {
    expect(locateIssue(RULES, 'rules.long.entry.conditions[7].left')).toBeNull();
    expect(locateIssue(RULES, 'rules.short.entry')).toBeNull();
  });

  it('gives up on a path that addresses nothing in the tree', () => {
    expect(locateIssue(RULES, 'strategy.settings.atrPeriod')).toBeNull();
  });

  it('handles being asked before any rules exist', () => {
    expect(locateIssue(undefined, 'strategy.long.signals.entry')).toBeNull();
    expect(locateIssue({}, 'strategy.long.signals.entry')).toBeNull();
  });
});

describe('withoutServerVerdict', () => {
  const deferred = [
    {
      code: 'UNKNOWN_INDICATOR' as const,
      path: 'rules.long.entry.conditions[0].left',
      message: '',
    },
    { code: 'UNKNOWN_NODE_TYPE' as const, path: 'rules.short.entry.conditions[0]', message: '' },
  ];

  it('keeps everything while the bot has said nothing', () => {
    expect(withoutServerVerdict(deferred, [])).toEqual(deferred);
  });

  // Le bot a signale la meme chose : l'hypothese « version plus recente » tombe.
  it('drops an issue the server reported at the same place', () => {
    const kept = withoutServerVerdict(deferred, [
      {
        code: 'UNKNOWN_INDICATOR',
        path: 'strategy.long.signals.entry.conditions[0].left',
        message: 'nope',
      },
    ]);

    expect(kept.map((i) => i.code)).toEqual(['UNKNOWN_NODE_TYPE']);
  });

  it('needs the same code, not just the same place', () => {
    const kept = withoutServerVerdict(deferred, [
      {
        code: 'INVALID_TREND_PERIOD',
        path: 'strategy.long.signals.entry.conditions[0].left',
        message: 'nope',
      },
    ]);

    expect(kept).toHaveLength(2);
  });

  it('needs the same place, not just the same code', () => {
    const kept = withoutServerVerdict(deferred, [
      {
        code: 'UNKNOWN_INDICATOR',
        path: 'strategy.short.signals.exit.conditions[0].left',
        message: '',
      },
    ]);

    expect(kept).toHaveLength(2);
  });

  it('ignores a server issue that addresses nothing in the tree', () => {
    const kept = withoutServerVerdict(deferred, [
      { code: 'UNKNOWN_INDICATOR', path: 'expressions[0].operand', message: '' },
    ]);

    expect(kept).toHaveLength(2);
  });
});

describe('unrecognisedNodeIssues', () => {
  // Un indicateur inconnu laisse une condition parfaitement editable : l'annoncer
  // en lecture seule etait faux.
  it('keeps only what actually makes a node unreadable for this build', () => {
    const issues = unrecognisedNodeIssues([
      {
        code: 'UNKNOWN_INDICATOR' as const,
        path: 'rules.long.entry.conditions[0].left',
        message: '',
      },
      { code: 'UNKNOWN_NODE_TYPE' as const, path: 'rules.long.entry.conditions[1]', message: '' },
      {
        code: 'UNKNOWN_COMPARISON_OPERATOR' as const,
        path: 'rules.long.entry.conditions[2]',
        message: '',
      },
    ]);

    expect(issues.map((i) => i.code)).toEqual(['UNKNOWN_NODE_TYPE', 'UNKNOWN_COMPARISON_OPERATOR']);
  });

  it('returns nothing for an empty list', () => {
    expect(unrecognisedNodeIssues([])).toEqual([]);
  });
});
