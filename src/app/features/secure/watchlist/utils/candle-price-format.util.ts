import type { CandleSnapshot } from '@syldel/hl-shared-types';
import type { PriceFormatCustom } from 'lightweight-charts';

/** Le type de la librairie demande un prix marqué `BarPrice` : le nôtre prend tout nombre. */
type CandlePriceFormat = Omit<PriceFormatCustom, 'formatter'> & {
  formatter: (price: number) => string;
};

/**
 * Le format des prix du chart, sur l'axe et en tête d'écran : autant de décimales que les bougies en portent.
 *
 * Sans lui, lightweight-charts en montre deux pour tous les marchés : `xyz:BRENTOIL` à 88,618 se lisait
 * « 88.62 », et `PURR/USDC` « 0.07 » (jusqu'au 2026-12-23).
 *
 * Lu dans les bougies, qui sont déjà là. La règle d'Hyperliquid (`priceDecimals`, types partagés) donne le même
 * nombre — mesuré le 2026-12-23 sur 11 séries de 9 marchés, HIP-3 et spot compris —, mais demande le
 * `szDecimals` du marché, donc une requête de plus, qui peut échouer. Pour **afficher**, les bougies suffisent ;
 * pour un prix qui **part** vers l'exchange, c'est cette règle qu'il faut.
 *
 * Le **plus grand** nombre de décimales vaut pour toutes, Hyperliquid retirant les zéros de fin (`88.56` à côté
 * de `88.621`).
 *
 * Un format à nous, et non celui de la librairie (`type: 'price'`) : sans décimale, comme sur BTC, celui-là
 * tronque au lieu d'arrondir (lu dans la 5.2.0), et une moyenne à 48410,9 se lirait « 48410 ».
 */
export function candlePriceFormat(
  candles: readonly Pick<CandleSnapshot, 'o' | 'h' | 'l' | 'c'>[],
): CandlePriceFormat {
  let decimals = 0;
  for (const { o, h, l, c } of candles) {
    for (const price of [o, h, l, c]) decimals = Math.max(decimals, decimalsOf(price));
  }

  return {
    type: 'custom',
    minMove: Number(`1e-${decimals}`),
    formatter: (price) => price.toFixed(decimals),
  };
}

/** Passe par `Number` pour ôter les zéros de fin, puis lit l'exposant : sous 1e-6, `String` rend « 1.2e-7 ». */
function decimalsOf(price: string): number {
  const [digits, exponent = '0'] = String(Number(price)).split('e');
  return Math.max(0, (digits.split('.')[1]?.length ?? 0) - Number(exponent));
}
