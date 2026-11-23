import type {
  IExchangeStrategy,
  LogicalGroup,
  StrategyParameter,
} from '@syldel/trading-shared-types';
import {
  ruleBranchesOf,
  STRATEGY_DOCUMENT_SCHEMA_VERSION,
  toExchangeStrategy,
  toStrategyDocument,
} from './strategy-document.model';

const PARAMETERS: StrategyParameter[] = [
  { id: 'long.entry', label: 'Long Entry Rules', type: 'rule-builder', defaultValue: null },
  { id: 'atrPeriod', label: 'ATR Period', type: 'number', defaultValue: 14 },
  { id: 'short.exit', label: 'Short Exit Rules', type: 'rule-builder', defaultValue: null },
  { id: 'useOracle', label: 'Use Oracle', type: 'boolean', defaultValue: false },
];

describe('ruleBranchesOf', () => {
  it('keeps the rule-builder fields and drops the scalar ones', () => {
    expect(ruleBranchesOf(PARAMETERS)).toEqual([
      { id: 'long.entry', label: 'Long Entry Rules' },
      { id: 'short.exit', label: 'Short Exit Rules' },
    ]);
  });

  // C'est le test « cette stratégie se pilote-t-elle par règles ? ».
  it('returns nothing for a hard-coded strategy', () => {
    expect(ruleBranchesOf(undefined)).toEqual([]);
    expect(ruleBranchesOf([])).toEqual([]);
    expect(ruleBranchesOf([PARAMETERS[1]])).toEqual([]);
  });

  it('keeps the labels the server sent rather than deriving them from the id', () => {
    expect(ruleBranchesOf(PARAMETERS).map((branch) => branch.label)).toEqual([
      'Long Entry Rules',
      'Short Exit Rules',
    ]);
  });
});

const ENTRY: LogicalGroup = { type: 'logical', operator: 'AND', conditions: [] };

describe('toStrategyDocument', () => {
  const SOURCE = {
    name: 'BTC breakout',
    description: 'Breaks out of the range',
    rules: { long: { entry: ENTRY } },
  };

  it('carries the name, description and rules over', () => {
    const document = toStrategyDocument(SOURCE, 'st_1');

    expect(document.id).toBe('st_1');
    expect(document.name).toBe('BTC breakout');
    expect(document.description).toBe('Breaks out of the range');
    expect(document.rules).toBe(SOURCE.rules);
  });

  it('omits the description rather than storing an empty one', () => {
    const document = toStrategyDocument({ name: 'X', rules: {} }, 'st_2');

    expect('description' in document).toBe(false);
  });

  // Rien dans `IExchangeStrategy` ne dit quel build a écrit ces règles : le
  // document repart donc de la version courante, sans prétendre en savoir plus.
  it('stamps the current schema version', () => {
    expect(toStrategyDocument(SOURCE, 'st_4').schemaVersion).toBe(STRATEGY_DOCUMENT_SCHEMA_VERSION);
  });

  // Appelée avec une stratégie de paire entière (`{ ...pair.strategy, rules }`),
  // elle ne garde que ce que la bibliothèque connaît.
  it('leaves behind everything that is not rules', () => {
    const strategy: IExchangeStrategy = {
      name: 'BTC breakout',
      shortname: 'advanced-rules',
      exitBehavior: 'NEVER',
      settings: { atrPeriod: 14 },
      long: { protective: [] },
    };

    const document = toStrategyDocument({ ...strategy, rules: SOURCE.rules }, 'st_5');

    expect('settings' in document).toBe(false);
    expect('long' in document).toBe(false);
    expect('exitBehavior' in document).toBe(false);
  });
});

describe('toExchangeStrategy', () => {
  const DOCUMENT = toStrategyDocument(
    { name: 'Both', rules: { long: { entry: ENTRY, exit: ENTRY }, short: { entry: ENTRY } } },
    'st_6',
  );

  // La forme par côté de trading-shared-types 0.36.0 : ce que le bot valide
  // et exécute. Chaque côté des règles devient ses signaux, activés.
  it('turns each side of the rules into its signals, enabled', () => {
    expect(toExchangeStrategy(DOCUMENT, 'STRATEGY_SIGNAL')).toEqual({
      name: 'Both',
      shortname: 'advanced-rules',
      exitBehavior: 'STRATEGY_SIGNAL',
      long: { signals: { enabled: true, entry: ENTRY, exit: ENTRY } },
      short: { signals: { enabled: true, entry: ENTRY } },
    });
  });

  it('writes the exit behaviour it is given, and leaves out a side without rules', () => {
    const strategy = toExchangeStrategy(
      toStrategyDocument({ name: 'Long', rules: { long: { entry: ENTRY } } }, 'st_7'),
      'NEVER',
    );

    expect(strategy.exitBehavior).toBe('NEVER');
    expect('short' in strategy).toBe(false);
  });
});
