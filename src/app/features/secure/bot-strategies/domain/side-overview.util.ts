import type {
  IExchangeStrategy,
  LatentOrderEntry,
  ProtectiveOrderEntry,
  StrategySideKey,
} from '@syldel/trading-shared-types';
import { hasCondition } from './order-entry-shares.util';
import {
  distanceUnitSuffix,
  protectiveDistanceLabel,
  type StoredPriceDistance,
} from './protective-distance.util';
import { SIDE_KEYS, SIDE_LABELS, sideSignalsActive } from './strategy-sides.util';

/**
 * ============================================================================
 * 📊 UN CÔTÉ D'UNE STRATÉGIE, EN BARRES
 *
 * Ce que la carte d'une paire et la vue d'ensemble du builder montrent d'un
 * côté : ses règles allumées ou non, puis une barre par sorte d'ordre — les
 * latents, les TP, les SL —, un segment par ordre.
 *
 * Les pastilles d'avant donnaient chaque ordre sans leur somme : savoir ce qui
 * couvre la position demandait de l'additionner soi-même.
 * ============================================================================
 */

export type OrderBarKind = 'latent' | 'tp' | 'sl';
export type OrderBarTone = 'primary' | 'success' | 'danger';

/** Un ordre dans sa barre : ce qu'il prend, et s'il faut une condition pour qu'il soit posé. */
export interface ShareOrder {
  percent: number;
  conditional: boolean;
}

/** Une barre, et ce qui s'écrit à côté : le dessin seul ne dirait rien à qui ne distingue pas les hachures. */
export interface OrderBar {
  kind: OrderBarKind;
  label: string;
  tone: OrderBarTone;
  /** Les ordres **allumés**, dans l'ordre où le bot les sert. */
  orders: ShareOrder[];
  /** Les parts seules : « 50% + 50% if », « 2 × 50% · 1 off », « off ». */
  shares: string;
  /** Les parts et leurs distances : « 2 × 50% · 0.5 / 1×ATR · 1 off ». */
  detail: string;
}

export interface SideOverview {
  key: StrategySideKey;
  label: string;
  /** Vert long, rouge short, comme partout dans l'app (`order-labels.util.ts`). */
  tone: 'success' | 'danger';
  /** `null` sans règles : une garde, un côté qui n'entre que par ses latents, une stratégie codée. */
  rulesOn: boolean | null;
  bars: OrderBar[];
}

const BARS: readonly { kind: OrderBarKind; label: string; tone: OrderBarTone }[] = [
  { kind: 'latent', label: 'Latents', tone: 'primary' },
  { kind: 'tp', label: 'TP', tone: 'success' },
  { kind: 'sl', label: 'SL', tone: 'danger' },
];

/** Les côtés qui portent quelque chose, chacun avec ses barres. */
export function sideOverviews(
  strategy: Pick<IExchangeStrategy, StrategySideKey> | undefined,
): SideOverview[] {
  return SIDE_KEYS.flatMap((key) => {
    const side = strategy?.[key];
    const bars = sideBars(side);
    if (!side?.signals && bars.length === 0) return [];
    return [
      {
        key,
        label: SIDE_LABELS[key],
        tone: key === 'long' ? ('success' as const) : ('danger' as const),
        rulesOn: side?.signals
          ? sideSignalsActive(strategy as IExchangeStrategy | undefined, key)
          : null,
        bars,
      },
    ];
  });
}

/** Les barres d'un côté : seulement les sortes d'ordres qu'il porte. */
export function sideBars(side: IExchangeStrategy[StrategySideKey]): OrderBar[] {
  return BARS.flatMap(({ kind, label, tone }) => {
    const entries =
      kind === 'latent'
        ? (side?.latent ?? [])
        : (side?.protective ?? []).filter((entry) => entry.tpsl === kind);
    return entries.length > 0 ? [{ kind, label, tone, ...describeOrders(entries) }] : [];
  });
}

/** Un ordre éteint n'est pas posé par le bot : il ne prend pas de place dans la barre, mais il se dit. */
function describeOrders(
  entries: readonly (LatentOrderEntry | ProtectiveOrderEntry)[],
): Pick<OrderBar, 'orders' | 'shares' | 'detail'> {
  const on = entries.filter((entry) => entry.enabled !== false);
  const off = entries.length - on.length;
  const orders = on.map((entry) => ({
    percent: Number(entry.sizePercent) || 0,
    conditional: hasCondition({ carried: entry }),
  }));
  if (on.length === 0) {
    const none = off > 1 ? `${off} off` : 'off';
    return { orders, shares: none, detail: none };
  }
  // À la fin : entre une part et sa distance, « 40% · 1 off · 1×ATR » donnait la distance à l'éteint.
  const rest = off > 0 ? ` · ${off} off` : '';
  const shares = sharesLabel(orders);
  const distances = distancesLabel(on.map((entry) => entry.distance));
  return { orders, shares: `${shares}${rest}`, detail: `${shares} · ${distances}${rest}` };
}

/**
 * Ce que chaque ordre prend : « 50% + 50% if », « 2 × 100% if » quand deux ordres qui se suivent
 * sont pareils. Le « if » porte sur la part qu'il suit : « 50 + 50% if » laissait deviner laquelle
 * des deux attendait une condition.
 */
export function sharesLabel(orders: readonly ShareOrder[]): string {
  const runs: { text: string; count: number }[] = [];
  for (const { percent, conditional } of orders) {
    const text = `${percent}%${conditional ? ' if' : ''}`;
    const last = runs.at(-1);
    if (last?.text === text) last.count++;
    else runs.push({ text, count: 1 });
  }
  return runs.map(({ text, count }) => (count > 1 ? `${count} × ${text}` : text)).join(' + ');
}

/**
 * Les distances, dans l'ordre des parts : « 0.5 / 1×ATR ». L'unité ne se met en facteur que si
 * toutes l'ont : une distance manquante ou d'une autre unité garde son propre libellé.
 */
export function distancesLabel(distances: readonly (StoredPriceDistance | undefined)[]): string {
  const labels = distances.map((distance) => protectiveDistanceLabel(distance));
  const unit = distances[0]?.unit;
  const suffix = distanceUnitSuffix(unit);
  const shared =
    distances.every((distance) => distance?.unit === unit) &&
    labels.every((label) => label.endsWith(suffix));
  if (!suffix || !shared) return labels.join(' / ');
  const values = labels.map((label) => label.slice(0, -suffix.length).trim());
  return [...values.slice(0, -1), labels.at(-1)].join(' / ');
}

/** Comment la barre se découpe. */
export interface ShareBarLayout {
  /** Un segment par ordre, dans l'ordre ; `grow` est sa part, en pour cent. */
  segments: { grow: number; conditional: boolean }[];
  /** Ce qui reste libre sous 100 %. */
  free: number;
  /**
   * Où tombent les 100 %, en pour cent de la largeur, quand le total les dépasse ; `null` sinon.
   * La barre s'étend alors au total : ce qui est à droite du trait n'est servi que si ce qui est à
   * gauche ne l'est pas — la règle du bot (`latent-share.ts`, `protective-plan.ts`).
   */
  limitAt: number | null;
}

export function shareBarLayout(orders: readonly ShareOrder[]): ShareBarLayout {
  const segments = orders.map(({ percent, conditional }) => ({
    grow: Math.max(0, percent),
    conditional,
  }));
  const total = segments.reduce((sum, { grow }) => sum + grow, 0);
  return {
    segments,
    free: Math.max(0, 100 - total),
    limitAt: total > 100 ? 10_000 / total : null,
  };
}
