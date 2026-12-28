import type { IndicatorMetadata, StrategySide } from '@syldel/trading-shared-types';
import type { StrategyDocument } from '../models/strategy-document.model';
import { importIssues, judgeImport, needsBotVerdict } from './strategy-import-check.util';

const INDICATORS = [
  {
    name: 'ema',
    parameters: [{ type: 'number', name: 'period', label: 'Period', defaultValue: 9 }],
  },
  {
    name: 'bb',
    parameters: [
      { type: 'number', name: 'period', label: 'Period', defaultValue: 20 },
      { type: 'number', name: 'stdDev', label: 'StdDev', defaultValue: 2 },
    ],
  },
] as unknown as IndicatorMetadata[];

/** « La clôture passe au-dessus de cet opérande ». */
function crossing(right: unknown): StrategySide {
  return {
    signals: {
      enabled: true,
      entry: {
        type: 'logical',
        operator: 'AND',
        conditions: [
          { type: 'cross', left: { type: 'price', field: 'close' }, right, direction: 'UP' },
        ],
      },
    },
  } as unknown as StrategySide;
}

function documentWith(long: StrategySide | undefined): StrategyDocument {
  return {
    id: 'st_1',
    name: 'Trial',
    block: { exitBehavior: 'STRATEGY_SIGNAL', ...(long ? { long } : {}) },
    createdAt: 1,
    updatedAt: 1,
    schemaVersion: 2,
  };
}

const EMA_21 = { type: 'indicator', name: 'ema', period: 21 };
const judge = (long: StrategySide | undefined, indicators: IndicatorMetadata[] | null) => {
  const document = documentWith(long);
  return judgeImport(document, importIssues(document), indicators);
};

/**
 * Ce que l'import accepte, refuse, ou accepte comme brouillon. La ligne de partage : **refusé** ce
 * qui serait lu autrement qu'écrit, **brouillon** ce qui se lit très bien et ne peut pas encore
 * tourner — sans quoi un brouillon exporté ne reviendrait jamais.
 */
describe('judgeImport', () => {
  it('has nothing against a strategy the bot would run', () => {
    expect(judge(crossing(EMA_21), INDICATORS)).toEqual({ refused: [], draft: [] });
  });

  // L'essai du 2026-12-24 : `params: { period: 21 }` a fait trader une EMA 9.
  it('refuses the misplaced parameters of the trial, once and with their place', () => {
    const { refused } = judge(
      crossing({ type: 'indicator', name: 'ema', params: { period: 21 } }),
      INDICATORS,
    );

    expect(refused).toHaveLength(1);
    expect(refused[0]).toContain('Unknown field "params"');
    expect(refused[0]).toContain('block.long.signals.entry.conditions[0].right');
  });

  it('refuses a value that would be read as another', () => {
    expect(judge(crossing({ ...EMA_21, period: '21' }), INDICATORS).refused).toHaveLength(1);
  });

  // Valide pour le bot, qui prend alors son défaut : c'est la même EMA 9 par un autre chemin.
  it('refuses a parameter left out, and names the default the bot would take', () => {
    const { refused } = judge(crossing({ type: 'indicator', name: 'ema' }), INDICATORS);

    expect(refused).toEqual([
      'The "period" of ema is missing at block.long.signals.entry.conditions[0].right: the bot ' +
        'would take its default, 9. Write the value you want.',
    ]);
  });

  it('looks for a missing parameter in the latent entries and the protections too', () => {
    const anchor = { source: 'EXPRESSION', expression: { type: 'indicator', name: 'bb' } };
    const order = { anchor, distance: { unit: 'ATR', value: 1 }, sizePercent: 100 };
    const side = {
      latent: [{ ...order, orderType: 'limit' }],
      protective: [{ ...order, tpsl: 'sl' }],
    } as unknown as StrategySide;
    const document = documentWith(side);

    const { refused } = judgeImport(document, [], INDICATORS);

    expect(refused.map((reason) => /missing at (\S+):/.exec(reason)?.[1])).toEqual([
      'block.long.latent[0].anchor.expression',
      'block.long.latent[0].anchor.expression',
      'block.long.protective[0].anchor.expression',
      'block.long.protective[0].anchor.expression',
    ]);
  });

  it('says nothing of a parameter when the catalogue could not be read, or ignores the name', () => {
    const bare = crossing({ type: 'indicator', name: 'ema' });

    expect(judge(bare, null).refused).toEqual([]);
    expect(judge(bare, []).refused).toEqual([]);
  });

  it('takes an unfinished strategy as a draft, and says what is left', () => {
    const empty = {
      signals: { enabled: true, entry: { type: 'logical', operator: 'AND', conditions: [] } },
    } as unknown as StrategySide;

    for (const side of [undefined, empty]) {
      const { refused, draft } = judge(side, INDICATORS);
      expect(refused).toEqual([]);
      expect(draft).toHaveLength(1);
    }
  });

  it('refuses an unfinished strategy that also carries something it cannot read', () => {
    const { refused, draft } = judge({ latents: [] } as unknown as StrategySide, INDICATORS);

    expect(refused).toHaveLength(1);
    expect(draft).toEqual([]);
  });

  // Un code que ce build ne connaît pas encore ne doit pas passer pour un brouillon.
  it('refuses by default what a newer bot reports', () => {
    const issue = { code: 'SOMETHING_NEW', path: 'strategy.long', message: 'New rule.' } as never;

    expect(judgeImport(documentWith(crossing(EMA_21)), [issue], INDICATORS).refused).toEqual([
      'New rule. Found at block.long.',
    ]);
  });

  // Une stratégie écrit la même EMA dix fois : sans sa place, une raison ne dit pas laquelle corriger.
  it('gives the place of every refusal, even when the message leaves it out', () => {
    const place = 'block.long.signals.entry.conditions[0].right';
    const faulty = [
      { ...EMA_21, name: 'foo' },
      { ...EMA_21, period: 2.5 },
      { ...EMA_21, subField: 'middle' },
      { ...EMA_21, params: {} },
      { type: 'price', field: 'zz' },
    ];

    for (const operand of faulty) {
      const { refused } = judge(crossing(operand), INDICATORS);
      expect(refused).toHaveLength(1);
      expect(refused[0]?.split(place)).toHaveLength(2);
    }
  });

  it('gives the place of what the bot reports without one', () => {
    const { refused } = judgeImport(
      documentWith(crossing(EMA_21)),
      [
        {
          code: 'UNKNOWN_INDICATOR',
          path: 'strategy.long.signals.entry.conditions[0].right',
          message: 'Unknown indicator "foo".',
        },
      ],
      INDICATORS,
    );

    expect(refused).toEqual([
      'Unknown indicator "foo". Found at block.long.signals.entry.conditions[0].right.',
    ]);
  });

  it('places what the bot reports where the pasted text writes it', () => {
    const issue = {
      code: 'UNKNOWN_FIELD',
      path: 'strategy.long.foo',
      message: 'Unknown field "foo" at strategy.long. Nothing reads it.',
    } as never;

    expect(judgeImport(documentWith(crossing(EMA_21)), [issue], INDICATORS).refused).toEqual([
      'Unknown field "foo" at block.long. Nothing reads it.',
    ]);
  });

  it('places what the bot reports on the whole strategy', () => {
    const issue = {
      code: 'NOTHING_CAN_ACT',
      path: 'strategy',
      message: 'The strategy at strategy can neither open nor protect a position.',
    } as const;

    expect(judgeImport(documentWith(undefined), [issue], INDICATORS).draft).toEqual([
      'The strategy at block can neither open nor protect a position.',
    ]);
  });
});

/** Le verdict du bot n'est demandé que là où il peut changer quelque chose. */
describe('needsBotVerdict', () => {
  const issuesOf = (right: unknown) => importIssues(documentWith(crossing(right)));

  it('asks nothing for a strategy without issue', () => {
    expect(needsBotVerdict(issuesOf(EMA_21))).toBe(false);
  });

  it('asks when only a newer bot could know the value', () => {
    expect(needsBotVerdict(issuesOf({ type: 'indicator', name: 'newcomer' }))).toBe(true);
    expect(needsBotVerdict(issuesOf({ ...EMA_21, smoothing: 2 }))).toBe(true);
  });

  it('asks nothing when the strategy is refused whatever the bot says', () => {
    expect(needsBotVerdict(issuesOf({ ...EMA_21, period: -1, smoothing: 2 }))).toBe(false);
  });
});
