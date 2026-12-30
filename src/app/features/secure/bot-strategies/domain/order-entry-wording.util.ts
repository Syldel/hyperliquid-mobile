import type {
  FollowMode,
  LatentOrderEntry,
  PriceAnchor,
  ProtectiveOrderEntry,
  StrategySideKey,
} from '@syldel/trading-shared-types';
import {
  formatOperand,
  type FormatOperandOptions,
} from '../../strategies/domain/strategy-format.util';
import { protectiveDistanceLabel } from './protective-distance.util';

/**
 * Libellés courts des modes de suivi. Écrits ici, et non servis, parce qu'ils
 * n'expliquent rien : l'explication qui compte est celle d'`adviseProtection`,
 * qui juge la **combinaison** entière et vit dans les types partagés.
 */
export const FOLLOW_MODE_LABELS: Readonly<Record<FollowMode, string>> = {
  FIXED: 'Fixed — computed once, at entry',
  TIGHTEN_ONLY: 'Tighten only — may move toward the price',
  WIDEN_ONLY: 'Widen only — may move away from the price',
  FREE: 'Free — follows its anchor both ways',
};

/** Le nom seul du mode : « Tighten only ». Un mode qu'un build plus récent aurait écrit garde son code. */
export function followModeName(mode: FollowMode): string {
  return FOLLOW_MODE_LABELS[mode]?.split(' — ')[0] ?? mode;
}

/**
 * Ce que l'ancre d'un latent ou d'une protection désigne, en une ligne lisible.
 *
 * `ENTRY` pour un latent : sans position, le bot prend le prix courant (`resolveAnchorPrice`) ;
 * l'éditeur d'ancre ne lui propose pas cette source.
 */
export function anchorLabel(anchor: PriceAnchor, options: FormatOperandOptions = {}): string {
  switch (anchor.source) {
    case 'ENTRY':
      return 'Entry price';
    case 'MARKET':
      return 'Market price';
    case 'EXPRESSION':
      return formatOperand(anchor.expression, options);
  }
}

/**
 * Un latent attend du bon côté du marché : sous l'ancre pour acheter, au-dessus pour vendre
 * (`syncOrderBookStructure` côté bot).
 */
export function isLatentAbove(side: StrategySideKey): boolean {
  return side === 'short';
}

/**
 * Le calcul du bot (`protective-plan.ts`) : un objectif de long et un stop de short sont au-dessus de
 * l'ancre, les deux autres au-dessous.
 */
export function isProtectionAbove(
  { tpsl }: Pick<ProtectiveOrderEntry, 'tpsl'>,
  side: StrategySideKey,
): boolean {
  return (tpsl === 'tp') === (side === 'long');
}

/** Où l'ordre se pose, en une ligne : « Entry price + 0.5×ATR ». */
export function orderPriceLabel(
  { anchor, distance }: Pick<LatentOrderEntry, 'anchor' | 'distance'>,
  above: boolean,
  options: FormatOperandOptions = {},
): string {
  return `${anchorLabel(anchor, options)} ${above ? '+' : '−'} ${protectiveDistanceLabel(distance)}`;
}
