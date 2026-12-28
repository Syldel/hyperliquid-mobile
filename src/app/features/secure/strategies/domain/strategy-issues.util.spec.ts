import type {
  RuleNode,
  StrategyRules,
  StrategyValidationIssue,
} from '@syldel/trading-shared-types';
import {
  collectEditorIssues,
  hasUnsupportedNodeAt,
  isLocallyExecutable,
  isOperandLocallySound,
  locateIssue,
  partitionStrategyIssues,
} from './strategy-issues.util';

function issue(code: StrategyValidationIssue['code'], path: string): StrategyValidationIssue {
  return { code, path, message: `${code} at ${path}` };
}

describe('partitionStrategyIssues', () => {
  it('defers catalog-dependent codes, whatever the path', () => {
    const issues = [
      issue('UNKNOWN_INDICATOR', 'rules.long.entry.conditions[0].left'),
      issue('INVALID_TRANSFORM_KIND', 'rules.long.entry.conditions[0].right'),
    ];

    const { blocking, deferred } = partitionStrategyIssues(issues, ['rules.long.entry']);

    expect(blocking).toEqual([]);
    expect(deferred).toHaveLength(2);
  });

  it('always blocks malformed-value codes', () => {
    const issues = [
      issue('INVALID_TREND_PERIOD', 'rules.long.entry.conditions[0]'),
      issue('EMPTY_LOGICAL_CONDITIONS', 'rules.short.entry'),
      issue('INVALID_OFFSET', 'rules.long.entry.conditions[1].left'),
    ];

    const { blocking, deferred } = partitionStrategyIssues(issues, []);

    expect(blocking).toHaveLength(3);
    expect(deferred).toEqual([]);
  });

  it('defers an unrecognised value outside every edited subtree', () => {
    const issues = [issue('UNKNOWN_NODE_TYPE', 'rules.short.entry.conditions[0]')];

    const { blocking, deferred } = partitionStrategyIssues(issues, ['rules.long.entry']);

    expect(blocking).toEqual([]);
    expect(deferred).toHaveLength(1);
  });

  it('blocks the same code when it sits inside what this build just edited', () => {
    const issues = [issue('UNKNOWN_NODE_TYPE', 'rules.long.entry.conditions[0]')];

    const { blocking, deferred } = partitionStrategyIssues(issues, ['rules.long.entry']);

    expect(blocking).toHaveLength(1);
    expect(deferred).toEqual([]);
  });

  it('does not attribute a sibling index to an edited one', () => {
    const issues = [issue('UNKNOWN_OPERAND_TYPE', 'rules.long.entry.conditions[10].left')];

    const { blocking, deferred } = partitionStrategyIssues(issues, [
      'rules.long.entry.conditions[1]',
    ]);

    expect(blocking).toEqual([]);
    expect(deferred).toHaveLength(1);
  });

  it('treats an empty edited-paths list as "this build authored nothing"', () => {
    const issues = [issue('UNKNOWN_CROSS_DIRECTION', 'rules.long.entry.conditions[0]')];

    expect(partitionStrategyIssues(issues).blocking).toEqual([]);
  });
});

describe('collectEditorIssues', () => {
  it('reports nothing on a well-formed tree', () => {
    const rules: StrategyRules = {
      long: {
        entry: {
          type: 'logical',
          operator: 'AND',
          conditions: [
            {
              type: 'comparison',
              left: { type: 'price', field: 'close' },
              operator: 'GT',
              right: { type: 'number', value: 10 },
            },
          ],
        },
      },
    };

    expect(collectEditorIssues(rules).blocking).toEqual([]);
    expect(collectEditorIssues(rules).deferred).toEqual([]);
  });

  it('blocks an empty branch — the draft state, never savable as executable', () => {
    const rules: StrategyRules = {
      long: { entry: { type: 'logical', operator: 'AND', conditions: [] } },
    };

    const { blocking } = collectEditorIssues(rules);
    expect(blocking.map((i) => i.code)).toEqual(['EMPTY_LOGICAL_CONDITIONS']);
    expect(blocking[0].path).toBe('rules.long.entry');
  });

  // Le scénario complet : document écrit par une version plus récente, ouvert ici.
  it('defers a node type this build does not know, and keeps the rest editable', () => {
    const alien = { type: 'quantum', threshold: 3 } as unknown as RuleNode;
    const rules: StrategyRules = {
      long: {
        entry: {
          type: 'logical',
          operator: 'AND',
          conditions: [
            alien,
            {
              type: 'comparison',
              left: { type: 'price', field: 'close' },
              operator: 'GT',
              right: { type: 'number', value: 1 },
            },
          ],
        },
      },
    };

    const { blocking, deferred } = collectEditorIssues(rules, ['rules.long.entry.conditions[1]']);

    expect(blocking).toEqual([]);
    expect(deferred.map((i) => i.code)).toEqual(['UNKNOWN_NODE_TYPE']);
    expect(deferred[0].path).toBe('rules.long.entry.conditions[0]');
  });

  /**
   * L'essai réel du 2026-12-24 : la période était rangée dans un `params` que rien ne lit, et une EMA 9 a
   * été tradée à la place d'une EMA 21. Le champ inconnu se laisse au bot — il a pu être ajouté depuis ce
   * build —, une période impossible se refuse ici.
   */
  describe('the fields and periods refused since shared types 0.60.0', () => {
    const closeAbove = (ema: Record<string, unknown>) =>
      ({
        long: {
          entry: {
            type: 'logical',
            operator: 'AND',
            conditions: [
              {
                type: 'comparison',
                left: { type: 'price', field: 'close' },
                operator: 'GT',
                right: { type: 'indicator', name: 'ema', ...ema },
              },
            ],
          },
        },
      }) as unknown as StrategyRules;
    const RIGHT = 'rules.long.entry.conditions[0].right';

    it('leaves a field it does not know to the bot, and marks its condition once refused', () => {
      const rules = closeAbove({ params: { period: 21 } });

      const { blocking, deferred } = collectEditorIssues(rules, ['rules.long.entry']);

      expect(blocking).toEqual([]);
      expect(deferred.map((i) => [i.code, i.path])).toEqual([['UNKNOWN_FIELD', `${RIGHT}.params`]]);
      expect(
        locateIssue(rules, 'strategy.long.signals.entry.conditions[0].right.params')?.nodePath,
      ).toBe('rules.long.entry.conditions[0]');
    });

    it.each([0, 2.5])('refuses a period of %s without asking the bot', (period) => {
      const { blocking } = collectEditorIssues(closeAbove({ period }));

      expect(blocking.map((i) => i.code)).toEqual(['INVALID_INDICATOR_PARAM']);
    });
  });

  it('handles undefined rules', () => {
    expect(collectEditorIssues(undefined)).toEqual({ blocking: [], deferred: [] });
  });
});

describe('hasUnsupportedNodeAt', () => {
  const issues = [
    issue('UNKNOWN_NODE_TYPE', 'rules.long.entry.conditions[0]'),
    issue('INVALID_TREND_PERIOD', 'rules.long.entry.conditions[1]'),
  ];

  it('reports the subtree carrying the unsupported node, and its ancestors', () => {
    expect(hasUnsupportedNodeAt('rules.long.entry.conditions[0]', issues)).toBe(true);
    expect(hasUnsupportedNodeAt('rules.long.entry', issues)).toBe(true);
  });

  it('ignores a merely malformed node', () => {
    expect(hasUnsupportedNodeAt('rules.long.entry.conditions[1]', issues)).toBe(false);
  });
});

describe('isLocallyExecutable', () => {
  const filled: StrategyRules = {
    long: {
      entry: {
        type: 'logical',
        operator: 'AND',
        conditions: [{ type: 'constant', value: true }],
      },
    },
  };

  it('accepts a strategy with something to evaluate', () => {
    expect(isLocallyExecutable(filled)).toBe(true);
  });

  it('rejects a strategy with neither side — POST /analysis would fail the whole request', () => {
    expect(isLocallyExecutable({})).toBe(false);
    expect(isLocallyExecutable(undefined)).toBe(false);
  });

  it('rejects a branch left empty', () => {
    expect(
      isLocallyExecutable({
        long: { entry: { type: 'logical', operator: 'AND', conditions: [] } },
      }),
    ).toBe(false);
  });

  // Un nœud venu d'un build plus récent n'est pas notre verdict à rendre.
  it('lets an unknown node through, for the server to judge', () => {
    const alien = { type: 'quantum' } as unknown as RuleNode;
    expect(
      isLocallyExecutable({
        long: { entry: { type: 'logical', operator: 'AND', conditions: [alien] } },
      }),
    ).toBe(true);
  });
});

describe('isOperandLocallySound', () => {
  it('accepts a well-formed operand', () => {
    expect(isOperandLocallySound({ type: 'price', field: 'close' })).toBe(true);
    expect(isOperandLocallySound({ type: 'number', value: 2 })).toBe(true);
  });

  // Le cas qui a motivé la fonction : `POST /analysis` valide `expressions[]`
  // en bloc, un seul opérande malformé fait tomber la requête entière.
  it('refuses a value this build knows is malformed', () => {
    expect(isOperandLocallySound({ type: 'number', value: 'abc' })).toBe(false);
    expect(isOperandLocallySound({ type: 'price', field: 'close', offset: -1 })).toBe(false);
  });

  // Tracée seule sur un chart, une telle ligne ferait refuser tous les indicateurs avec elle.
  it('refuses an indicator whose period is not a whole number of candles', () => {
    expect(isOperandLocallySound({ type: 'indicator', name: 'sma', period: 2.5 })).toBe(false);
    expect(isOperandLocallySound({ type: 'indicator', name: 'sma', period: 20 })).toBe(true);
  });

  it('refuses an operand that is not there at all', () => {
    expect(isOperandLocallySound(undefined)).toBe(false);
    expect(isOperandLocallySound(null)).toBe(false);
  });

  // Non reconnu n'est pas malformé : ce build peut simplement être plus vieux
  // que le bot, et se taire ici reviendrait à décider à sa place.
  it('lets an unrecognised value through, for the server to judge', () => {
    expect(isOperandLocallySound({ type: 'price', field: 'nonsense' })).toBe(true);
    expect(isOperandLocallySound({ type: 'indicator', name: 'brand_new', period: 9 })).toBe(true);
  });

  it('looks inside a composed operand', () => {
    const sound = {
      type: 'arith',
      operator: 'ADD',
      left: { type: 'price', field: 'close' },
      right: { type: 'number', value: 1 },
    };
    const rotten = { ...sound, right: { type: 'number', value: 'abc' } };

    expect(isOperandLocallySound(sound)).toBe(true);
    expect(isOperandLocallySound(rotten)).toBe(false);
  });
});
