import type { FollowMode, PriceAnchor } from '@syldel/trading-shared-types';
import {
  formatOperand,
  type FormatOperandOptions,
} from '../../strategies/domain/strategy-format.util';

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
