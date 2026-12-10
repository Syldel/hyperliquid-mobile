import type {
  BacktestExitLeg,
  ExplainedPosition,
  IExchangeStrategy,
  LogicalGroup,
  RuleTrace,
} from '@syldel/trading-shared-types';
import { explanationSections, formatTraceValue, traceRows } from './trade-explanation.util';

/**
 * La trace vient du bot, sans libellé ; l'arbre vient de la stratégie que l'app a envoyée. Chaque test
 * fixe une façon de les poser l'un sur l'autre, ou de refuser de le faire : une valeur affichée en face
 * de la mauvaise condition serait pire que pas d'explication.
 */

const H = 3_600_000;

const closeAbove = (value: number) =>
  ({
    type: 'comparison',
    operator: 'GT',
    left: { type: 'price', field: 'close' },
    right: { type: 'number', value },
  }) as const;

const ENTRY: LogicalGroup = {
  type: 'logical',
  operator: 'OR',
  conditions: [
    closeAbove(50),
    {
      type: 'cross',
      direction: 'UP',
      left: { type: 'indicator', name: 'ema', period: 9 },
      right: { type: 'indicator', name: 'ema', period: 21 },
    },
    { type: 'not', condition: closeAbove(200) },
  ],
};
const EXIT: LogicalGroup = { type: 'logical', operator: 'AND', conditions: [closeAbove(1000)] };

const strategy: IExchangeStrategy = {
  name: 'S',
  shortname: 'advanced-rules',
  exitBehavior: 'STRATEGY_SIGNAL',
  long: { signals: { enabled: true, entry: ENTRY, exit: EXIT } },
  short: { signals: { enabled: true, entry: EXIT } },
};

const entryTrace = (time: number, firstTrue: boolean): RuleTrace => ({
  rule: 'rules.long.entry',
  time,
  root: {
    type: 'logical',
    operator: 'OR',
    verdict: true,
    children: [
      { type: 'comparison', verdict: firstTrue, left: 88.236512, right: 50 },
      {
        type: 'cross',
        verdict: true,
        left: 88.5,
        right: 88.4,
        previousLeft: 88.3,
        previousRight: 88.35,
      },
      {
        type: 'not',
        verdict: true,
        child: { type: 'comparison', verdict: false, left: 88.2, right: 200 },
      },
    ],
  },
});

describe('formatTraceValue', () => {
  it('shows six significant digits, without trailing zeros', () => {
    expect(formatTraceValue(88.236512)).toBe('88.2365');
    expect(formatTraceValue(104523.456)).toBe('104523');
    expect(formatTraceValue(105)).toBe('105');
    expect(formatTraceValue(0.000123456789)).toBe('0.000123457');
  });

  // Pas de valeur à cette bougie : un trou visible, jamais un zéro.
  it('shows a dash for a value the operand did not have', () => {
    expect(formatTraceValue(null)).toBe('—');
  });
});

describe('traceRows', () => {
  it('lays the trace on the rule it was computed on, node by node', () => {
    const rows = traceRows(ENTRY, entryTrace(H, true));

    expect(
      rows.map(({ path, depth, label, verdict, values }) => ({
        path,
        depth,
        label,
        verdict,
        values,
      })),
    ).toEqual([
      { path: 'rules.long.entry', depth: 0, label: 'OR', verdict: true, values: null },
      {
        path: 'rules.long.entry.conditions[0]',
        depth: 1,
        label: 'close > 50',
        verdict: true,
        values: '88.2365 vs 50',
      },
      {
        path: 'rules.long.entry.conditions[1]',
        depth: 1,
        label: 'EMA(9) crosses above EMA(21)',
        verdict: true,
        values: '88.3 vs 88.35 → 88.5 vs 88.4',
      },
      {
        path: 'rules.long.entry.conditions[2]',
        depth: 1,
        label: 'NOT',
        verdict: true,
        values: null,
      },
      {
        path: 'rules.long.entry.conditions[2].condition',
        depth: 2,
        label: 'close > 200',
        verdict: false,
        values: '88.2 vs 200',
      },
    ]);
  });

  it('marks the conditions that stopped holding, with their values on the candle before', () => {
    const rows = traceRows(ENTRY, entryTrace(2 * H, false), { before: entryTrace(H, true) });

    const ceased = rows.filter((row) => row.ceased);
    expect(ceased).toEqual([
      expect.objectContaining({
        path: 'rules.long.entry.conditions[0]',
        values: '88.2365 vs 50',
        before: '88.2365 vs 50',
      }),
    ]);
    expect(rows.filter((row) => !row.ceased).every((row) => row.before === null)).toBe(true);
  });

  it('refuses a trace whose node is of another kind than the rule', () => {
    const trace = entryTrace(H, true);
    if (trace.root.type !== 'logical') throw new Error('fixture');
    trace.root.children[1] = { type: 'constant', verdict: true };

    expect(() => traceRows(ENTRY, trace)).toThrow(
      'The explanation does not match the rule: rules.long.entry.conditions[1] is a cross, its trace a constant.',
    );
  });

  it('refuses a trace whose group has another number of conditions', () => {
    const trace = entryTrace(H, true);
    if (trace.root.type !== 'logical') throw new Error('fixture');
    trace.root.children.pop();

    expect(() => traceRows(ENTRY, trace)).toThrow(
      'rules.long.entry has 3 conditions, its trace 2.',
    );
  });
});

describe('explanationSections', () => {
  const leg = (overrides: Partial<BacktestExitLeg>): BacktestExitLeg => ({
    time: 3 * H,
    price: 90,
    fraction: 1,
    reason: 'signal',
    cause: { kind: 'exit-rule', decidedAt: 3 * H },
    role: 'taker',
    decidedByConvention: false,
    ...overrides,
  });
  const position = (overrides: Partial<ExplainedPosition> = {}): ExplainedPosition => ({
    side: 'LONG',
    entryTime: H,
    entryPrice: 88,
    entryCause: { kind: 'signal', branches: [0, 1, 2] },
    exits: [leg({})],
    ...overrides,
  });
  const exitTrace = (rule: string, time: number): RuleTrace => ({
    rule,
    time,
    root: {
      type: 'logical',
      operator: 'AND',
      verdict: true,
      children: [{ type: 'comparison', verdict: true, left: 1001, right: 1000 }],
    },
  });
  const timeLabel = (ms: number) => `h${ms / H}`;

  it('names the entry by its branches and each exit by its cause, over the rule that decided', () => {
    const sections = explanationSections(
      position(),
      {
        entry: entryTrace(H, true),
        exits: [{ kind: 'exit-rule', rule: exitTrace('rules.long.exit', 3 * H) }],
      },
      strategy,
      { timeLabel },
    );

    expect(sections.map(({ title, note }) => ({ title, note }))).toEqual([
      { title: 'Entry · Branches 1 + 2 + 3', note: null },
      { title: 'Exit · exit rule', note: null },
    ]);
    expect(sections[1]!.rows![1]).toMatchObject({ label: 'close > 1000', values: '1001 vs 1000' });
  });

  // Étape 3c : une branche nommée se dit par son nom, dans le titre comme sur la ligne de son groupe.
  it('names a named branch in the title and on the row of its group', () => {
    const cross = ENTRY.conditions[1]!;
    const named: IExchangeStrategy = {
      ...strategy,
      long: {
        signals: {
          enabled: true,
          entry: {
            ...ENTRY,
            conditions: [
              ENTRY.conditions[0]!,
              { type: 'logical', operator: 'AND', label: 'Breakout', conditions: [cross] },
              ENTRY.conditions[2]!,
            ],
          },
          exit: EXIT,
        },
      },
    };
    const trace = entryTrace(H, true);
    const root = trace.root as Extract<RuleTrace['root'], { type: 'logical' }>;
    const groupedTrace: RuleTrace = {
      ...trace,
      root: {
        ...root,
        children: [
          root.children[0]!,
          { type: 'logical', operator: 'AND', verdict: true, children: [root.children[1]!] },
          root.children[2]!,
        ],
      },
    };

    const [entry] = explanationSections(
      position(),
      {
        entry: groupedTrace,
        exits: [{ kind: 'exit-rule', rule: exitTrace('rules.long.exit', 3 * H) }],
      },
      named,
      { timeLabel },
    );

    expect(entry!.title).toBe('Entry · Branch 1 + Breakout + Branch 3');
    expect(entry!.rows!.map((row) => row.label)).toEqual([
      'OR',
      'close > 50',
      'Breakout · AND',
      'EMA(9) crosses above EMA(21)',
      'NOT',
      'close > 200',
    ]);
  });

  // `exitBehavior` retient une sortie décidée à perte : la règle a été vraie bien avant la sortie.
  it('says when an exit was decided before it was carried out', () => {
    const [, exit] = explanationSections(
      position({ exits: [leg({ time: 5 * H, cause: { kind: 'exit-rule', decidedAt: 3 * H } })] }),
      {
        entry: entryTrace(H, true),
        exits: [{ kind: 'exit-rule', rule: exitTrace('rules.long.exit', 3 * H) }],
      },
      strategy,
      { timeLabel },
    );

    expect(exit!.note).toBe('Decided at h3, held by the exit behaviour until h5.');
  });

  it('explains a reversal by the entry rule of the other side', () => {
    const [, exit] = explanationSections(
      position({ exits: [leg({ cause: { kind: 'reversal', decidedAt: 3 * H } })] }),
      {
        entry: entryTrace(H, true),
        exits: [{ kind: 'reversal', opposite: exitTrace('rules.short.entry', 3 * H) }],
      },
      strategy,
      { timeLabel },
    );

    expect(exit).toMatchObject({
      title: 'Exit · reversal',
      note: 'The short entry rule became true.',
    });
    expect(exit!.rows![0]!.path).toBe('rules.short.entry');
  });

  it('explains an entry that ceased by the entry rule, its ceased conditions marked', () => {
    const [, exit] = explanationSections(
      position({
        exits: [
          leg({
            cause: {
              kind: 'entry-no-longer-true',
              decidedAt: 3 * H,
              ceased: ['rules.long.entry.conditions[0]'],
            },
          }),
        ],
      }),
      {
        entry: entryTrace(H, true),
        exits: [
          {
            kind: 'entry-no-longer-true',
            before: entryTrace(2 * H, true),
            after: entryTrace(3 * H, false),
          },
        ],
      },
      strategy,
      { timeLabel },
    );

    expect(exit!.rows!.filter((row) => row.ceased).map((row) => row.path)).toEqual([
      'rules.long.entry.conditions[0]',
    ]);
  });

  // Un latent et une protection n'ont pas de trace : la section le dit, au lieu d'un arbre vide.
  it('says what is not traced: the condition of a limit entry and of a protection', () => {
    const sections = explanationSections(
      position({
        entryCause: { kind: 'latent', index: 1 },
        exits: [
          leg({ fraction: 0.5, reason: 'stop-loss', cause: { kind: 'protection', index: 0 } }),
          leg({ fraction: 0.5 }),
        ],
      }),
      {
        entry: null,
        exits: [
          { kind: 'protection' },
          { kind: 'exit-rule', rule: exitTrace('rules.long.exit', 3 * H) },
        ],
      },
      strategy,
      { timeLabel },
    );

    expect(
      sections.map(({ title, note, rows }) => ({ title, note, traced: rows !== null })),
    ).toEqual([
      {
        title: 'Entry · Limit entry #2',
        note: 'A limit order filled. The condition that placed it is not traced.',
        traced: false,
      },
      { title: 'Exit #1 · stop-loss #1', note: 'Its condition is not traced.', traced: false },
      { title: 'Exit #2 · exit rule', note: null, traced: true },
    ]);
  });

  it.each<[string, Parameters<typeof explanationSections>[1], string]>([
    [
      'another number of exits',
      { entry: entryTrace(H, true), exits: [] },
      'The explanation has 0 exit(s) for a position with 1.',
    ],
    [
      'an exit of another cause',
      { entry: entryTrace(H, true), exits: [{ kind: 'protection' }] },
      'The explanation of exit #1 is a protection, the exit a exit-rule.',
    ],
    [
      'no entry trace for a signal entry',
      { entry: null, exits: [{ kind: 'exit-rule', rule: exitTrace('rules.long.exit', 3 * H) }] },
      'The explanation has no trace for the entry rule.',
    ],
  ])('refuses an explanation with %s', (_label, explanation, message) => {
    expect(() => explanationSections(position(), explanation, strategy, { timeLabel })).toThrow(
      message,
    );
  });

  it('refuses to explain by a rule the strategy does not have', () => {
    expect(() =>
      explanationSections(
        position({ side: 'SHORT', exits: [leg({})] }),
        {
          entry: exitTrace('rules.short.entry', H),
          exits: [{ kind: 'exit-rule', rule: exitTrace('rules.short.exit', 3 * H) }],
        },
        strategy,
        { timeLabel },
      ),
    ).toThrow('The explanation traces the short exit rule, which this strategy does not have.');
  });
});
