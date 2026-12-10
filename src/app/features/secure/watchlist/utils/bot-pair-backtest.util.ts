import type { TradingPair } from '@models/user.interface';
import type { CandleInterval } from '@syldel/hl-shared-types';
import {
  backtestabilityOf,
  isLegacyPair,
  type AccountProfile,
  type IExchangeStrategy,
} from '@syldel/trading-shared-types';
import { candleIntervalOf } from '@utils/hl-interval.utils';

/**
 * ============================================================================
 * 🤖 BOT PAIR BACKTEST
 * Backtester **ce que le bot exécute** sur une paire, et non un document de la bibliothèque.
 *
 * Une paire porte une copie figée de sa stratégie, avec ses latents et ses protections, que la
 * bibliothèque n'a pas : depuis les types partagés 0.38.0, `/analysis` rejoue ce bloc entier. Ce
 * backtest n'est donc pas une référence de la watchlist — il n'est pas enregistré, il vient d'un
 * lien de Bot Strategies, et il disparaît avec la page.
 *
 * Toute raison de ne pas le faire est **dite**, jamais tue : une paire introuvable, une forme
 * ancienne que le bot ne lit plus, une stratégie codée en dur ou qui ne fait que protéger, un
 * intervalle sans bougies. Un lien qui ouvrirait le chart sans backtest se lirait comme « aucun
 * trade sur la fenêtre ».
 * ============================================================================
 */

export interface BotPairBacktest {
  /** Voir `botPairStrategyId`. */
  id: string;
  /**
   * Ce que la puce, le bandeau et la modale affichent : `Bot strategy`, toujours.
   *
   * Pas `strategy.name` : pour une stratégie à règles, c'est le nom du **type** — relevé sur le
   * compte le 2026-11-26, `"Advanced Logical Rules"` sur toute paire, quelles que soient ses
   * règles. Il ne distinguait rien, et tronquait le titre de la modale à 360 px. Une paire par
   * marché et par exchange : sur le chart de ce marché, « la stratégie du bot » la désigne seule.
   */
  name: string;
  exchangeKey: string;
  pairName: string;
  /**
   * L'intervalle où le bot fait passer la paire. Le backtest ne se demande qu'à celui-là : la même
   * stratégie sur d'autres bougies est une autre stratégie, et le chiffre ne dirait plus rien de
   * ce que le bot fait.
   */
  interval: CandleInterval;
  strategy: IExchangeStrategy;
}

export type BotPairBacktestResolution =
  | { kind: 'ready'; backtest: BotPairBacktest }
  | { kind: 'refused'; reason: string };

/**
 * L'id d'un backtest de paire. Préfixé pour ne jamais rencontrer celui d'un document de la
 * bibliothèque, qui est un UUID : la réponse de `/analysis` se range par id, et deux résultats sous
 * la même clé s'écraseraient sans un mot.
 */
export function botPairStrategyId(exchangeKey: string, pairName: string): string {
  return `pair:${exchangeKey}:${pairName}`;
}

/** Ce qu'une paire permet de backtester, ou pourquoi elle ne le permet pas. */
export function botPairBacktestOf(
  exchangeKey: string,
  pair: TradingPair,
): BotPairBacktestResolution {
  const strategy = pair.strategy;
  if (!strategy) {
    return {
      kind: 'refused',
      reason: `${pair.name} has no strategy: there is nothing to backtest.`,
    };
  }

  // Avant le reste : la forme ancienne, le bot ne la lit plus du tout, et ce qu'on rejouerait
  // ne serait pas ce qu'il exécuterait après migration.
  if (isLegacyPair(pair)) {
    return {
      kind: 'refused',
      reason: `${pair.name} is saved in the previous format: review its migration in Bot Strategies before backtesting it.`,
    };
  }

  const backtestability = backtestabilityOf(strategy);
  if (backtestability.state !== 'backtestable') {
    return { kind: 'refused', reason: backtestability.reason };
  }

  const interval = candleIntervalOf(pair.interval);
  if (interval === null) {
    return {
      kind: 'refused',
      reason: `${pair.name} runs on interval code "${pair.interval}", for which Hyperliquid serves no candles.`,
    };
  }

  return {
    kind: 'ready',
    backtest: {
      id: botPairStrategyId(exchangeKey, pair.name),
      name: 'Bot strategy',
      exchangeKey,
      pairName: pair.name,
      interval,
      strategy,
    },
  };
}

/** La même chose, depuis le compte : ce que le chart lit quand un lien de Bot Strategies l'ouvre. */
export function botPairBacktestFromUser(
  user: Pick<AccountProfile, 'tradingSettings'>,
  exchangeKey: string,
  pairName: string,
): BotPairBacktestResolution {
  const pair = user.tradingSettings?.[exchangeKey]?.pairs.find((p) => p.name === pairName);
  if (!pair) {
    return {
      kind: 'refused',
      reason: `No ${exchangeKey} pair named ${pairName} in the bot settings: there is nothing to backtest.`,
    };
  }
  return botPairBacktestOf(exchangeKey, pair);
}
