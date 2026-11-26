import {
  chartIntervalToMinutes,
  isLegacyPair,
  nextPassAt,
  RULES_STRATEGY_SHORTNAME,
  sideSignalsEnabled,
  type ChartInterval,
  type IExchange,
  type IExchangePair,
  type IExchangeStrategy,
  type PassScheduleMeta,
  type StrategySideKey,
} from '@syldel/trading-shared-types';
import { botManagedPairs } from '../../perp-summary/position-protection.util';
import type { OrderKind } from './order-limit.util';

/**
 * ============================================================================
 * CE QUE LE BOT FERA D'UN ORDRE POSÉ À LA MAIN SUR UNE DE SES PAIRES
 *
 * Les ordres du bot ne portent pas de `cloid` : il ne distingue pas les siens de ceux posés depuis
 * l'app, et un passage peut annuler ou remplacer ce qu'on vient de poser. Décidé le 2026-11-23
 * (`docs/strategies/strategy-model.md`, « Les ordres manuels sur une paire du bot ») : l'app le
 * **dit à la pose**, avec l'heure du prochain passage, plutôt que de laisser l'utilisateur le
 * découvrir dans la liste des ordres.
 *
 * Chaque phrase reprend un comportement lu dans le bot, pas supposé (relu le 2026-11-23) :
 *
 * - **à plat, sans latent actif**, une stratégie qui peut entrer purge tous les ordres limite, stop
 *   et take-profit de son marché (`hl-protection.service.ts`, branche « à plat ») ;
 * - **à plat, avec des latents**, elle annule ce qui ne correspond pas à l'un d'eux ;
 * - **une garde** (ni signaux qui décident, ni latent) ne touche à rien à plat ;
 * - **en position**, une stratégie qui peut entrer annule tout ordre limite qui n'est pas
 *   `reduceOnly` : un latent resté au carnet ferait grandir ou retournerait la position
 *   (`entry-orders-in-position.ts`, dans le bot, depuis le 2026-11-25). Une garde n'y touche pas ;
 * - **en position**, avec au moins une protection active de ce côté, le bot envoie son plan et le
 *   gateway retire les SL et TP qui n'en font pas partie — un TP manuel disparaît même si le plan
 *   n'a qu'un stop (`placeBatchProtectiveOrders` : `params.tp ?? []`). **Sans** protection active,
 *   il ne touche à aucun SL ni TP (mesuré sur le service le 2026-11-23 : plan vide, stop manuel au
 *   carnet, rien d'envoyé) ;
 * - **la sortie sur signal** suit `judgeExit` (`perp-decision.ts`) : le côté de la position cesse de
 *   signaler, ou l'autre côté signale une entrée, chacun seulement s'il décide ; puis
 *   `exitBehavior` filtre.
 *
 * ⚠️ Ce texte dit ce que la **configuration** demande, pas que le bot tourne : un bot arrêté ou en
 * mode développement ne fait rien. Comme `botManagedPairs`, dont la règle est reprise.
 *
 * ⚠️ Le bot refuse aussi une paire dont la stratégie est invalide pour une autre raison que
 * l'ancienne forme ; l'app ne le sait qu'en la faisant valider, et ne l'affirme donc pas ici.
 * ============================================================================
 */

export type HeldSide = 'LONG' | 'SHORT' | 'FLAT';

export interface ManualOrderBotNoticeInput {
  coin: string;
  /** Le profil de l'utilisateur ; `'unreadable'` s'il n'a pas pu être lu, `undefined` en chargement. */
  tradingSettings: Record<string, IExchange> | 'unreadable' | undefined;
  /** La position tenue sur le marché ; `null` si elle n'a pas pu être lue. */
  held: HeldSide | null;
  order: {
    kind: OrderKind;
    isBuy: boolean;
    reduceOnly: boolean;
    /** Un TP ou un SL est attaché à l'ordre principal. */
    attachesProtections: boolean;
  };
  /** La cadence servie par le bot ; `null` si elle n'a pas pu être lue (ou un bot antérieur à 0.37.0). */
  passSchedules: PassScheduleMeta[] | null;
  now: number;
  /** L'heure d'un instant, telle que l'écran l'écrit ailleurs. */
  formatTime: (ms: number) => string;
}

export interface BotPairNotice {
  tone: 'info' | 'warning';
  lines: string[];
}

type PerpSide = 'LONG' | 'SHORT';

const SIDE_KEY: Record<PerpSide, StrategySideKey> = { LONG: 'long', SHORT: 'short' };
const OTHER: Record<PerpSide, PerpSide> = { LONG: 'SHORT', SHORT: 'LONG' };

/** L'avertissement à montrer, ou `null` quand le bot ne gère pas ce marché ou n'y change rien. */
export function manualOrderBotNotice(input: ManualOrderBotNoticeInput): BotPairNotice | null {
  const { coin, tradingSettings } = input;
  if (!coin || tradingSettings === undefined) return null;

  if (tradingSettings === 'unreadable') {
    return {
      tone: 'warning',
      lines: [
        `Whether the bot manages ${coin} is unknown: your profile could not be read. If it does, it may cancel or replace this order at its next pass.`,
      ],
    };
  }

  if (!botManagedPairs(tradingSettings).has(coin)) return null;
  const pair = tradingSettings['hyperliquid'].pairs.find(
    (p) => p.name === coin && p.enabled === true,
  )!;

  const header = `The bot manages ${coin} (${intervalLabel(pair.interval)}). ${nextPassText(pair, input)}`;

  if (isLegacyPair(pair)) {
    return {
      tone: 'info',
      lines: [
        header,
        'Its strategy is saved in the previous format, which the bot refuses: it does nothing on this pair until the strategy is migrated.',
      ],
    };
  }

  const effects = [...restingOrderEffects(pair, input), ...positionEffects(pair, input)];
  if (effects.length === 0) return null;

  return {
    tone: effects.some((e) => e.tone === 'warning') ? 'warning' : 'info',
    lines: [header, ...effects.map((e) => e.text)],
  };
}

interface Effect {
  tone: 'info' | 'warning';
  text: string;
}

/** Ce qu'un passage fait d'un ordre au carnet : à plat, puis en position. */
function restingOrderEffects(pair: IExchangePair, input: ManualOrderBotNoticeInput): Effect[] {
  const { order, held } = input;
  const resting = order.kind !== 'market' && !order.reduceOnly;
  if (!resting) return [];

  const strategy = pair.strategy as IExchangeStrategy | undefined;
  if (held === 'LONG' || held === 'SHORT') return inPositionRestingEffects(pair, input, held);

  const when = held === null ? 'If no position is open by then' : 'While no position is open';
  const latents = activeLatentCount(strategy);

  // Une paire **sans** stratégie garde la purge : ce n'est pas une garde (`hl-protection.service.ts`).
  const isGuard = strategy !== undefined && !canEnter(strategy);
  if (isGuard) {
    return [
      { tone: 'info', text: `${when}, its strategy only protects: it leaves this order alone.` },
    ];
  }

  const flat: Effect =
    latents === 0
      ? {
          tone: 'warning',
          text: `${when}, it cancels every limit, stop and take-profit order on ${pair.name}: this one is cancelled if it has not filled.`,
        }
      : {
          tone: 'warning',
          text: `${when}, it cancels the orders that do not match its latent orders: this one may be cancelled.`,
        };

  // Position illisible : l'ordre est annulé dans l'autre cas aussi, et c'est à dire.
  if (held === null && order.kind === 'limit' && canEnter(strategy)) {
    return [
      flat,
      {
        tone: 'warning',
        text: 'If a position is open by then, it cancels every limit order that is not reduce-only, this one included.',
      },
    ];
  }
  return [flat];
}

/**
 * En position, une stratégie qui peut entrer annule les ordres limite qui ne sont pas `reduceOnly`
 * (`entry-orders-in-position.ts`, dans le bot). Un ordre déclencheur relève des protections
 * (`positionEffects`), pas de cette règle : le bot le range avec les stops et take-profits.
 */
function inPositionRestingEffects(
  pair: IExchangePair,
  input: ManualOrderBotNoticeInput,
  held: PerpSide,
): Effect[] {
  const strategy = pair.strategy as IExchangeStrategy | undefined;
  if (input.order.kind !== 'limit' || !canEnter(strategy)) return [];

  const orderSide: PerpSide = input.order.isBuy ? 'LONG' : 'SHORT';
  // De l'autre côté, l'intention est souvent une sortie : le marquer reduce-only la garde.
  const hint = orderSide === held ? '' : ' Mark it reduce-only to keep it as an exit.';
  return [
    {
      tone: 'warning',
      text: `While your ${lower(held)} position is open, it cancels every limit order on ${pair.name} that is not reduce-only: this one is cancelled if it has not filled.${hint}`,
    },
  ];
}

/** Ce que le bot fait de la position que cet ordre tient, ouvre ou protège. */
function positionEffects(pair: IExchangePair, input: ManualOrderBotNoticeInput): Effect[] {
  const { order, held } = input;
  const orderSide: PerpSide = order.isBuy ? 'LONG' : 'SHORT';
  const strategy = pair.strategy as IExchangeStrategy | undefined;

  let side: PerpSide;
  let opener: string;
  if (held === 'LONG' || held === 'SHORT') {
    // Un ordre qui réduit la position, ou un TP/SL reduce-only, la laisse du même côté. Un ordre
    // de l'autre côté qui ne réduit qu'elle n'appelle rien : la fermer en partie est un geste à soi.
    if (orderSide !== held && order.kind !== 'trigger') return [];
    side = held;
    opener = `On your ${lower(side)} position`;
  } else {
    // À plat (ou position illisible) : un ordre reduce-only n'ouvre rien.
    if (order.reduceOnly || order.kind === 'trigger') return [];
    side = orderSide;
    opener = order.kind === 'market' ? 'Once this position is open' : 'If this order fills';
  }

  const effects: Effect[] = [];
  const active = activeProtectionCount(strategy, side);
  const otherActive = activeProtectionCount(strategy, OTHER[side]);

  if (active > 0) {
    const yours =
      order.kind === 'trigger'
        ? ': this order included'
        : order.attachesProtections
          ? ': the ones you attach here included'
          : '';
    effects.push({
      tone: yours ? 'warning' : 'info',
      text: `${opener}, it replaces every stop-loss and take-profit with its own ${plural(active, `${lower(side)} protection`)}${yours}.`,
    });
  } else {
    // ⚠️ Le cas que 0.36.0 a créé : avant, une seule liste valait pour les deux côtés.
    effects.push({
      tone: otherActive > 0 ? 'warning' : 'info',
      text:
        `${opener}, it places no protection and leaves your stop-loss and take-profit alone: its strategy protects no ${lower(side)} position` +
        (otherActive > 0 ? `, only a ${lower(OTHER[side])} one.` : '.'),
    });
  }

  const exit = exitText(strategy, side);
  if (exit) effects.push({ tone: 'warning', text: `${opener}, ${exit}` });

  return effects;
}

/** Quand un signal ferme la position, selon `judgeExit` puis `exitBehavior`. */
function exitText(strategy: IExchangeStrategy | undefined, side: PerpSide): string | null {
  if (!strategy) return null;
  const deciding = decidingSides(strategy);
  if (!deciding[side] && !deciding[OTHER[side]]) return null;
  if (strategy.exitBehavior === 'NEVER') return null;

  let reasons: string;
  if (strategy.shortname !== RULES_STRATEGY_SHORTNAME) {
    reasons = 'its code decides to exit';
  } else {
    const parts: string[] = [];
    if (deciding[side]) parts.push(`its ${lower(side)} rules no longer signal`);
    if (deciding[OTHER[side]]) parts.push(`its ${lower(OTHER[side])} rules signal an entry`);
    reasons = parts.join(' or ');
  }

  // `EXIT_ON_PROFIT_ONLY` laisse passer un PnL nul : le bot compare `>= 0`.
  const unless = strategy.exitBehavior === 'EXIT_ON_PROFIT_ONLY' ? ', unless it is at a loss' : '';
  return `it closes the position at a pass where ${reasons}${unless}.`;
}

/** Les côtés qui décident par leurs signaux : la règle de `decidingSidesOf`, dans le bot. */
function decidingSides(strategy: IExchangeStrategy | undefined): Record<PerpSide, boolean> {
  if (!strategy) return { LONG: false, SHORT: false };
  if (strategy.shortname !== RULES_STRATEGY_SHORTNAME) return { LONG: true, SHORT: true };
  return {
    LONG: sideSignalsEnabled(strategy, 'long'),
    SHORT: sideSignalsEnabled(strategy, 'short'),
  };
}

/**
 * La stratégie peut-elle ouvrir une position : un côté qui décide, ou un latent actif. Sinon c'est
 * une garde. La règle de `canEnter`, dans le bot (`strategy-sides.ts`).
 */
function canEnter(strategy: IExchangeStrategy | undefined): boolean {
  const deciding = decidingSides(strategy);
  return deciding.LONG || deciding.SHORT || activeLatentCount(strategy) > 0;
}

/** Une entrée sans `enabled` est active (0.36.0). */
function activeLatentCount(strategy: IExchangeStrategy | undefined): number {
  return (['long', 'short'] as const)
    .flatMap((key) => strategy?.[key]?.latent ?? [])
    .filter((entry) => entry.enabled !== false).length;
}

function activeProtectionCount(strategy: IExchangeStrategy | undefined, side: PerpSide): number {
  return (strategy?.[SIDE_KEY[side]]?.protective ?? []).filter((entry) => entry.enabled !== false)
    .length;
}

function nextPassText(pair: IExchangePair, input: ManualOrderBotNoticeInput): string {
  if (input.passSchedules === null) {
    return 'Its pass schedule could not be read from the bot: when it next passes is unknown.';
  }
  const schedule = input.passSchedules.find((s) => s.interval === pair.interval);
  if (!schedule) {
    return `The bot does not schedule ${intervalLabel(pair.interval)} pairs: it never passes on this one.`;
  }
  const at = nextPassAt(schedule, input.now);
  // Arrondi vers le bas : annoncer plus de temps qu'il n'en reste ferait croire à un délai qui n'existe pas.
  const minutes = Math.floor((at - input.now) / 60_000);
  const delay = minutes < 1 ? 'within a minute' : `in ${minutes} min`;
  return `Its next pass is at ${input.formatTime(at)}, ${delay}.`;
}

/** `'60'` → `1h` : l'intervalle tel qu'un trader l'écrit. */
export function intervalLabel(interval: ChartInterval | string): string {
  const minutes = chartIntervalToMinutes[interval as ChartInterval];
  if (!minutes) return interval;
  if (minutes < 60) return `${minutes}m`;
  if (minutes < 1440) return `${minutes / 60}h`;
  return `${minutes / 1440}D`;
}

function lower(side: PerpSide): string {
  return side.toLowerCase();
}

function plural(n: number, word: string): string {
  return `${n} ${word}${n > 1 ? 's' : ''}`;
}
