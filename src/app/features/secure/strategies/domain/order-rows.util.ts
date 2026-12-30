import {
  DEFAULT_FOLLOW_MODE,
  type LatentOrderEntry,
  type ProtectiveOrderEntry,
  type StrategySideKey,
} from '@syldel/trading-shared-types';
import {
  followModeName,
  isLatentAbove,
  isProtectionAbove,
  orderPriceLabel,
} from '../../bot-strategies/domain/order-entry-wording.util';
import type { OrderEntryShares } from '../../bot-strategies/domain/order-entry-shares.util';
import {
  sideBars,
  type OrderBar,
  type OrderBarKind,
  type OrderBarTone,
} from '../../bot-strategies/domain/side-overview.util';
import { SIDE_LABELS } from '../../bot-strategies/domain/strategy-sides.util';
import type { StrategyBlock } from '../models/strategy-document.model';
import { formatRuleNode, type FormatRuleNodeOptions } from './strategy-format.util';
import { parseStrategyPath } from './strategy-path.util';

/**
 * ============================================================================
 * 🧾 LES ORDRES D'UN CÔTÉ, UN PAR LIGNE
 *
 * La vue d'ensemble de l'éditeur les liste ; toucher une ligne ouvre la fiche de
 * l'ordre. Une ligne dit ce que l'ordre prend, où il se pose et à quelle
 * condition : assez pour le reconnaître sans l'ouvrir.
 * ============================================================================
 */

/** Un ordre du bloc, désigné comme le fait le bot : son côté, sa liste, son rang. */
export interface OrderRef {
  side: StrategySideKey;
  list: 'latent' | 'protective';
  index: number;
}

export interface OrderRow {
  ref: OrderRef;
  tag: 'Buy' | 'Sell' | 'TP' | 'SL';
  tone: OrderBarTone;
  /** Un ordre éteint reste listé : c'est de sa fiche qu'on le rallume. */
  on: boolean;
  share: string;
  price: string;
  /** « if RSI(14) > 45 · Tighten only » ; vide quand il n'y a rien à ajouter. */
  detail: string;
}

export function latentRows(
  block: StrategyBlock,
  side: StrategySideKey,
  options: FormatRuleNodeOptions,
): OrderRow[] {
  return (block[side]?.latent ?? []).map((entry, index) => ({
    ref: { side, list: 'latent', index },
    tag: side === 'long' ? 'Buy' : 'Sell',
    tone: 'primary',
    ...common(entry, isLatentAbove(side), options),
    detail: [
      // Le bot refuse tout autre type : la ligne le dit, sans attendre qu'on l'ouvre.
      entry.orderType === 'limit' ? '' : `stored as a ${String(entry.orderType)} order, refused`,
      conditionLabel(entry, options),
    ]
      .filter(Boolean)
      .join(' · '),
  }));
}

export function protectionRows(
  block: StrategyBlock,
  side: StrategySideKey,
  options: FormatRuleNodeOptions,
): OrderRow[] {
  return (block[side]?.protective ?? []).map((entry, index) => ({
    ref: { side, list: 'protective', index },
    tag: entry.tpsl === 'tp' ? 'TP' : 'SL',
    tone: entry.tpsl === 'tp' ? 'success' : 'danger',
    ...common(entry, isProtectionAbove(entry, side), options),
    detail: [
      conditionLabel(entry, options),
      followModeName(entry.followMode ?? DEFAULT_FOLLOW_MODE),
      entry.boundedByEntry ? 'never past entry' : '',
    ]
      .filter(Boolean)
      .join(' · '),
  }));
}

function common(
  entry: LatentOrderEntry | ProtectiveOrderEntry,
  above: boolean,
  options: FormatRuleNodeOptions,
): Pick<OrderRow, 'on' | 'share' | 'price'> {
  return {
    on: entry.enabled !== false,
    share: `${entry.sizePercent}%`,
    price: orderPriceLabel(entry, above, options),
  };
}

function conditionLabel(
  entry: LatentOrderEntry | ProtectiveOrderEntry,
  options: FormatRuleNodeOptions,
): string {
  return entry.condition ? `if ${formatRuleNode(entry.condition, options)}` : '';
}

/** Le titre de sa fiche. Le numéro est le rang dans la liste, celui de la relecture d'un import et du bot. */
export function orderTitle(block: StrategyBlock, { side, list, index }: OrderRef): string {
  const name =
    list === 'latent'
      ? side === 'long'
        ? 'Limit buy'
        : 'Limit sell'
      : block[side]?.protective?.[index]?.tpsl === 'tp'
        ? 'Take profit'
        : 'Stop loss';
  return `${SIDE_LABELS[side]} · ${name} #${index + 1}`;
}

/** La barre où l'ordre prend sa part, et son segment : `-1` s'il est éteint, donc absent de la barre. */
export function orderBarOf(
  block: StrategyBlock,
  { side, list, index }: OrderRef,
): { bar: OrderBar; segment: number } | null {
  const entries: readonly (LatentOrderEntry | ProtectiveOrderEntry)[] = block[side]?.[list] ?? [];
  const kindOf = (entry: LatentOrderEntry | ProtectiveOrderEntry): OrderBarKind =>
    'tpsl' in entry ? entry.tpsl : 'latent';
  const entry = entries[index];
  if (!entry) return null;

  const bar = sideBars(block[side]).find(({ kind }) => kind === kindOf(entry));
  if (!bar) return null;
  const drawn = entries.filter((e) => kindOf(e) === kindOf(entry) && e.enabled !== false);
  return { bar, segment: drawn.indexOf(entry) };
}

/** Ce que les ordres d'une barre prennent ensemble, pour l'avis au-delà de 100 % et la place qui reste. */
export function barShares({ orders }: Pick<OrderBar, 'orders'>): OrderEntryShares {
  const sum = (conditional: boolean) =>
    orders
      .filter((order) => order.conditional === conditional)
      .reduce((total, { percent }) => total + percent, 0);
  return { always: sum(false), conditional: sum(true) };
}

/** Où le bot situe cet ordre dans une stratégie : la racine de toutes ses anomalies. */
export function orderPath({ side, list, index }: OrderRef): string {
  return `strategy.${side}.${list}[${index}]`;
}

/**
 * L'ordre qu'une anomalie du bot désigne (`strategy.long.protective[1].condition`), ou `null` si elle
 * vise autre chose, ou un ordre qui n'est plus là.
 */
export function locateOrder(block: StrategyBlock, issuePath: string): OrderRef | null {
  const [root, side, list, index] = parseStrategyPath(issuePath) ?? [];
  if (root !== 'strategy' || typeof index !== 'number') return null;
  if (side !== 'long' && side !== 'short') return null;
  if (list !== 'latent' && list !== 'protective') return null;
  return block[side]?.[list]?.[index] ? { side, list, index } : null;
}
