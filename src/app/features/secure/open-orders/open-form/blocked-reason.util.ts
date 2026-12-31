import { MIN_ORDER_VALUE_USD } from '@utils/order-minimum.utils';
import { MAX_MAX_SLIPPAGE_PCT, MIN_MAX_SLIPPAGE_PCT } from '../market-order/market-execution.util';
import { blocksPlacement, type MarketDataState } from './active-asset.util';
import { blocksOnMarketMeta, type MarketMetaState } from './market-meta-state.util';
import { isPositivePrice, type OrderKind } from './order-limit.util';

/**
 * ============================================================================
 * POURQUOI L'ORDRE NE PEUT PAS PARTIR
 *
 * Une seule réponse, `null` ou une phrase, et c'est elle qui désactive le bouton : il ne peut donc plus
 * être bloqué sans que l'écran dise pourquoi. Avant le 2026-12-31, un booléen le bloquait et rien ne le
 * disait. Un prix vide se lisait comme un prix saisi (le champ montre le prix du marché en exemple), et
 * un bouton terni passe pour un vert mal choisi.
 *
 * Une raison à la fois, dans l'ordre de l'écran : la première à corriger.
 * ============================================================================
 */
export interface BlockedReasonInput {
  coin: string;
  isPerp: boolean;
  /** Buy / Sell plutôt que Long / Short (`OrderFormComponent.usesBuySell`). */
  usesBuySell: boolean;
  marketData: MarketDataState;
  marketMeta: MarketMetaState;
  orderKind: OrderKind;
  isBuy: boolean;
  tpsl: 'tp' | 'sl';
  limitPx: string;
  triggerPx: string;
  /** La taille saisie, et celle qui partirait une fois arrondie (`sentSize`, `NaN` si illisible). */
  typedSz: string;
  sentSz: number;
  /** Un prix que la grille du marché ne sait pas écrire (`unwritablePriceRefusal`). */
  unwritablePrice: string | null;
  slippageInvalid: boolean;
  checkingPosition: boolean;
  /** Le prix est du mauvais côté du marché ; le limite, du mauvais côté du déclencheur. */
  priceOnWrongSide: boolean;
  limitOnWrongSide: boolean;
  belowMinimum: boolean;
  protectionRefused: boolean;
}

export function blockedReason(input: BlockedReasonInput): string | null {
  const { orderKind } = input;
  if (!input.coin) return 'Choose an asset.';

  // Ces deux-là ont leur bandeau en haut du formulaire, avec la cause et « Retry » : on y renvoie.
  if (blocksPlacement(input.marketData)) {
    return 'The market price is missing: see the message at the top of this form.';
  }
  if (input.marketMeta === 'loading') return 'Reading the market…';
  if (blocksOnMarketMeta(input.marketMeta)) {
    return 'This market could not be read: see the message at the top of this form.';
  }

  if (orderKind === 'market') {
    if (!input.isPerp) return 'A market order is only available on a perp market.';
    if (input.slippageInvalid) {
      return `The max slippage must be between ${MIN_MAX_SLIPPAGE_PCT} % and ${MAX_MAX_SLIPPAGE_PCT} %.`;
    }
    if (input.checkingPosition) return 'Re-reading the position…';
  }

  // Le déclencheur d'abord : le limite en est dérivé.
  if (orderKind === 'trigger' && !isPositivePrice(input.triggerPx)) return 'Enter a trigger price.';
  if (orderKind !== 'market' && !isPositivePrice(input.limitPx)) return 'Enter a limit price.';

  // `!(> 0)` et non `<= 0` : `NaN` n'est ni l'un ni l'autre, et une taille vide partait en « NaN »,
  // bouton actif, que seul le gateway refusait (mesuré le 2026-12-31).
  if (!(input.sentSz > 0)) {
    return parseFloat(input.typedSz) > 0
      ? 'This size rounds to 0 on this market: enter a larger one.'
      : 'Enter a size.';
  }

  if (input.unwritablePrice) return input.unwritablePrice;
  if (input.priceOnWrongSide) return wrongSideOfMarket(input);
  if (input.limitOnWrongSide) {
    return `The limit price must be ${input.isBuy ? 'at or above' : 'at or below'} the trigger price.`;
  }
  if (input.belowMinimum) return `Hyperliquid refuses an order under ${MIN_ORDER_VALUE_USD} $.`;
  if (input.protectionRefused) {
    return `A protective order is under ${MIN_ORDER_VALUE_USD} $: change the size or remove it.`;
  }
  return null;
}

function wrongSideOfMarket(input: BlockedReasonInput): string {
  const { isBuy, usesBuySell, orderKind, tpsl } = input;
  if (orderKind === 'trigger') {
    // Un achat ferme un short : son stop est au-dessus du marché, son take profit en dessous.
    const above = tpsl === 'sl' ? isBuy : !isBuy;
    const name = tpsl === 'sl' ? 'Stop Loss' : 'Take Profit';
    return `This ${name} must trigger ${above ? 'above' : 'below'} the market.`;
  }
  const side = usesBuySell ? (isBuy ? 'buy' : 'sell') : isBuy ? 'long' : 'short';
  return `The limit price of a ${side} must not be ${isBuy ? 'above' : 'below'} the market.`;
}
