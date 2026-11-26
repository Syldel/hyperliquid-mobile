import type { TradingPair } from '@models/user.interface';
import type { IExchangeStrategy, LogicalGroup } from '@syldel/trading-shared-types';
import {
  botPairBacktestFromUser,
  botPairBacktestOf,
  botPairStrategyId,
} from './bot-pair-backtest.util';

/**
 * Backtester une paire, c'est rejouer ce que le bot exécute. Chaque raison de ne pas le faire est
 * dite : un lien qui ouvrirait le chart sans backtest se lirait comme « aucun trade ».
 */
const TREE: LogicalGroup = { type: 'logical', operator: 'AND', conditions: [] };

const strategy = (overrides: Partial<IExchangeStrategy> = {}): IExchangeStrategy => ({
  shortname: 'advanced-rules',
  name: 'HMA 9X21',
  exitBehavior: 'STRATEGY_SIGNAL',
  long: { signals: { enabled: true, entry: TREE } },
  ...overrides,
});

const pair = (overrides: Partial<TradingPair> = {}): TradingPair => ({
  name: 'xyz:BRENTOIL',
  ratio: 10,
  interval: '240',
  strategy: strategy(),
  ...overrides,
});

describe('botPairBacktestOf', () => {
  it('backtests the block the bot runs, at the interval it runs it on', () => {
    const resolution = botPairBacktestOf('hyperliquid', pair());

    expect(resolution).toEqual({
      kind: 'ready',
      backtest: {
        id: 'pair:hyperliquid:xyz:BRENTOIL',
        name: 'Bot strategy',
        exchangeKey: 'hyperliquid',
        pairName: 'xyz:BRENTOIL',
        interval: '4h',
        strategy: strategy(),
      },
    });
  });

  it('refuses a pair without a strategy', () => {
    expect(botPairBacktestOf('hyperliquid', pair({ strategy: undefined }))).toEqual({
      kind: 'refused',
      reason: 'xyz:BRENTOIL has no strategy: there is nothing to backtest.',
    });
  });

  // Le bot ne lit plus la forme ancienne : ce qu'on rejouerait ne serait pas ce qu'il exécute.
  it('refuses a pair saved in the previous format, before anything else', () => {
    const legacy = { ...pair(), exitBehavior: 'ALWAYS' } as TradingPair;

    const resolution = botPairBacktestOf('hyperliquid', legacy);

    expect(resolution.kind).toBe('refused');
    expect(resolution.kind === 'refused' && resolution.reason).toContain('previous format');
  });

  it('gives the reason a strategy cannot be replayed, as the shared types word it', () => {
    const guard = pair({
      strategy: strategy({ long: { signals: { enabled: false, entry: TREE } } }),
    });

    const resolution = botPairBacktestOf('hyperliquid', guard);

    expect(resolution.kind).toBe('refused');
    expect(resolution.kind === 'refused' && resolution.reason).toContain('nothing to backtest');
  });

  it('refuses an interval Hyperliquid serves no candles for, rather than the nearest one', () => {
    const resolution = botPairBacktestOf('hyperliquid', pair({ interval: '180' }));

    expect(resolution).toEqual({
      kind: 'refused',
      reason: 'xyz:BRENTOIL runs on interval code "180", for which Hyperliquid serves no candles.',
    });
  });

  // `strategy.name` est le nom du type (« Advanced Logical Rules »), le même sur toute paire.
  it('names it after the bot, not after the strategy type', () => {
    const resolution = botPairBacktestOf(
      'hyperliquid',
      pair({ strategy: strategy({ name: 'Advanced Logical Rules' }) }),
    );

    expect(resolution.kind === 'ready' && resolution.backtest.name).toBe('Bot strategy');
  });
});

describe('botPairBacktestFromUser', () => {
  const user = { tradingSettings: { hyperliquid: { enabled: true, pairs: [pair()] } } };

  it('finds the pair by exchange and name', () => {
    expect(botPairBacktestFromUser(user, 'hyperliquid', 'xyz:BRENTOIL').kind).toBe('ready');
  });

  it('says so when the pair is not in the bot settings any more', () => {
    expect(botPairBacktestFromUser(user, 'hyperliquid', 'ETH')).toEqual({
      kind: 'refused',
      reason: 'No hyperliquid pair named ETH in the bot settings: there is nothing to backtest.',
    });
    expect(botPairBacktestFromUser(user, 'other', 'xyz:BRENTOIL').kind).toBe('refused');
  });
});

describe('botPairStrategyId', () => {
  // La réponse de `/analysis` se range par id : un document de la bibliothèque est un UUID.
  it('cannot collide with a library document id', () => {
    expect(botPairStrategyId('hyperliquid', 'ETH')).toBe('pair:hyperliquid:ETH');
  });
});
