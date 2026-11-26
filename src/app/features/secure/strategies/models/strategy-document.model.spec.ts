import type {
  IExchangeStrategy,
  LogicalGroup,
  ProtectiveOrderEntry,
  StrategyParameter,
} from '@syldel/trading-shared-types';
import {
  activeDocumentRules,
  blockCanAct,
  documentRules,
  migrateStrategyDocument,
  ruleBranchesOf,
  STRATEGY_DOCUMENT_SCHEMA_VERSION,
  toAnalysisRequest,
  toExchangeStrategy,
  toStrategyDocument,
  withBlockRules,
  type StrategyBlock,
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
const EXIT: LogicalGroup = { type: 'logical', operator: 'OR', conditions: [] };
const SL: ProtectiveOrderEntry = {
  tpsl: 'sl',
  distance: { unit: 'PERCENT', value: 2 },
  sizePercent: 100,
} as ProtectiveOrderEntry;

describe('toStrategyDocument', () => {
  const PAIR_STRATEGY: IExchangeStrategy = {
    name: 'BTC breakout',
    shortname: 'advanced-rules',
    description: 'Breaks out of the range',
    exitBehavior: 'NEVER',
    settings: { atrPeriod: 14 },
    long: { signals: { enabled: false, entry: ENTRY }, protective: [SL] },
  };

  // Depuis le schéma 2, le document range le bloc entier : un interrupteur éteint ou une
  // protection de la paire perdus en rouvrant le builder changeraient ce que le bot exécute.
  it('carries the whole block over: switches, exit behaviour and protections', () => {
    const document = toStrategyDocument(PAIR_STRATEGY, 'st_1');

    expect(document.id).toBe('st_1');
    expect(document.name).toBe('BTC breakout');
    expect(document.description).toBe('Breaks out of the range');
    expect(document.block).toEqual({
      exitBehavior: 'NEVER',
      long: { signals: { enabled: false, entry: ENTRY }, protective: [SL] },
    });
  });

  it('leaves behind the shortname and settings, which the library does not know', () => {
    const document = toStrategyDocument(PAIR_STRATEGY, 'st_2');

    expect('settings' in document).toBe(false);
    expect('settings' in document.block).toBe(false);
    expect('shortname' in document.block).toBe(false);
  });

  it('omits the description rather than storing an empty one', () => {
    const document = toStrategyDocument({ name: 'X', exitBehavior: 'NEVER' }, 'st_3');

    expect('description' in document).toBe(false);
  });

  // Rien dans `IExchangeStrategy` ne dit quel build a écrit ce bloc : le
  // document repart donc de la version courante, sans prétendre en savoir plus.
  it('stamps the current schema version', () => {
    expect(toStrategyDocument(PAIR_STRATEGY, 'st_4').schemaVersion).toBe(
      STRATEGY_DOCUMENT_SCHEMA_VERSION,
    );
  });
});

describe('toExchangeStrategy', () => {
  // Emballer, jamais transformer : ce que le bot valide et backteste est le bloc rangé, à
  // l'identique — un côté éteint reste éteint, une protection reste là.
  it('wraps the block as it is stored, with the rules identity', () => {
    const document = toStrategyDocument(
      {
        name: 'Both',
        exitBehavior: 'EXIT_ON_PROFIT_ONLY',
        long: { signals: { enabled: true, entry: ENTRY, exit: EXIT } },
        short: { signals: { enabled: false, entry: ENTRY }, protective: [SL] },
      },
      'st_6',
    );

    expect(toExchangeStrategy(document)).toEqual({
      name: 'Both',
      shortname: 'advanced-rules',
      exitBehavior: 'EXIT_ON_PROFIT_ONLY',
      long: { signals: { enabled: true, entry: ENTRY, exit: EXIT } },
      short: { signals: { enabled: false, entry: ENTRY }, protective: [SL] },
    });
  });

  it('is what a backtest request carries, under the document id', () => {
    const document = toStrategyDocument({ name: 'Long', exitBehavior: 'NEVER' }, 'st_7');

    expect(toAnalysisRequest(document)).toEqual({
      id: 'st_7',
      name: 'Long',
      strategy: toExchangeStrategy(document),
    });
  });
});

describe('documentRules / activeDocumentRules', () => {
  const DOCUMENT = toStrategyDocument(
    {
      name: 'Long only, short kept',
      exitBehavior: 'STRATEGY_SIGNAL',
      long: { signals: { enabled: true, entry: ENTRY, exit: EXIT } },
      short: { signals: { enabled: false, entry: ENTRY } },
    },
    'st_8',
  );

  // Le builder édite les deux côtés : un côté éteint garde ses règles, pour être rallumé.
  it('reads the rules of both sides, on or off', () => {
    expect(documentRules(DOCUMENT)).toEqual({
      long: { entry: ENTRY, exit: EXIT },
      short: { entry: ENTRY },
    });
  });

  // Le chart n'évalue que ce que le bot évalue.
  it('keeps only the sides whose rules are on', () => {
    expect(activeDocumentRules(DOCUMENT)).toEqual({ long: { entry: ENTRY, exit: EXIT } });
  });
});

describe('withBlockRules', () => {
  const BLOCK: StrategyBlock = {
    exitBehavior: 'NEVER',
    long: { signals: { enabled: false, entry: ENTRY }, protective: [SL] },
  };

  it('keeps the switch of a side that already had rules', () => {
    expect(withBlockRules(BLOCK, { long: { entry: EXIT } }).long?.signals?.enabled).toBe(false);
  });

  // S'il reçoit des règles, c'est pour qu'elles décident ; un côté éteint l'a été explicitement.
  it('switches on a side that receives its first rules', () => {
    expect(withBlockRules(BLOCK, { short: { entry: ENTRY } }).short?.signals?.enabled).toBe(true);
  });

  it('takes the switch it is given over the stored one', () => {
    expect(withBlockRules(BLOCK, { long: { entry: ENTRY } }, { long: true }).long?.signals).toEqual(
      {
        enabled: true,
        entry: ENTRY,
      },
    );
  });

  // Changer de règles ne doit pas effacer ce qui protège une position.
  it('keeps the protections of a side whose rules are removed', () => {
    expect(withBlockRules(BLOCK, {})).toEqual({
      exitBehavior: 'NEVER',
      long: { protective: [SL] },
    });
  });

  it('omits a side left with nothing, and keeps the exit behaviour', () => {
    const block: StrategyBlock = {
      exitBehavior: 'NEVER',
      short: { signals: { enabled: true, entry: ENTRY } },
    };

    expect(withBlockRules(block, {})).toEqual({ exitBehavior: 'NEVER' });
  });
});

describe('blockCanAct', () => {
  // La règle `NOTHING_CAN_ACT` du bot, recopiée en pré-contrôle.
  it('is true for rules that are on', () => {
    expect(
      blockCanAct({ exitBehavior: 'NEVER', long: { signals: { enabled: true, entry: ENTRY } } }),
    ).toBe(true);
  });

  it('is false for rules that are off on both sides, with nothing else', () => {
    expect(
      blockCanAct({
        exitBehavior: 'NEVER',
        long: { signals: { enabled: false, entry: ENTRY } },
        short: { signals: { enabled: false, entry: ENTRY } },
      }),
    ).toBe(false);
  });

  // La garde : elle ne fait que protéger, et c'est une stratégie valide.
  it('is true for an active protection alone', () => {
    expect(blockCanAct({ exitBehavior: 'NEVER', short: { protective: [SL] } })).toBe(true);
  });

  it('is false when every protection is switched off', () => {
    expect(
      blockCanAct({ exitBehavior: 'NEVER', short: { protective: [{ ...SL, enabled: false }] } }),
    ).toBe(false);
  });

  it('is false for an empty block', () => {
    expect(blockCanAct({ exitBehavior: 'NEVER' })).toBe(false);
  });
});

describe('migrateStrategyDocument', () => {
  const V1 = {
    id: 'st_v1',
    name: 'HMA 9X21',
    description: 'Cross',
    rules: { long: { entry: ENTRY, exit: EXIT }, short: { entry: ENTRY } },
    createdAt: 1,
    updatedAt: 2,
    schemaVersion: 1,
  };

  // Le bloc sous lequel un document 1 était déjà backtesté, validé et posé sur une paire : la
  // migration ne change le sens de rien.
  it('turns a version 1 document into its block: rules on, default exit behaviour, nothing else', () => {
    expect(migrateStrategyDocument(V1)).toEqual({
      id: 'st_v1',
      name: 'HMA 9X21',
      description: 'Cross',
      block: {
        exitBehavior: 'STRATEGY_SIGNAL',
        long: { signals: { enabled: true, entry: ENTRY, exit: EXIT } },
        short: { signals: { enabled: true, entry: ENTRY } },
      },
      createdAt: 1,
      updatedAt: 2,
      schemaVersion: 2,
    });
  });

  it('does not keep the rules beside the block', () => {
    expect('rules' in migrateStrategyDocument(V1)!).toBe(false);
  });

  it('migrates a version 1 document without any rule into an empty block', () => {
    expect(migrateStrategyDocument({ ...V1, rules: {} })?.block).toEqual({
      exitBehavior: 'STRATEGY_SIGNAL',
    });
  });

  it('returns a document that already carries a block as it is', () => {
    const v2 = { id: 'st_v2', name: 'X', block: { exitBehavior: 'NEVER' }, schemaVersion: 2 };
    expect(migrateStrategyDocument(v2)).toBe(v2);
  });

  // Un document plus récent garde sa version, pour continuer à se déclarer comme tel.
  it('keeps a newer schema version', () => {
    expect(migrateStrategyDocument({ ...V1, schemaVersion: 7 })?.schemaVersion).toBe(7);
  });

  it('refuses what carries neither a block nor rules', () => {
    expect(migrateStrategyDocument({ id: 'x', name: 'x' })).toBeNull();
    expect(migrateStrategyDocument({ ...V1, rules: [] })).toBeNull();
    expect(migrateStrategyDocument(null)).toBeNull();
    expect(migrateStrategyDocument('rules')).toBeNull();
  });
});
