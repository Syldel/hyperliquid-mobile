import { priceDecimals } from '@syldel/hl-shared-types';
import { candlePriceFormat } from './candle-price-format.util';

/** Des bougies dont seuls les prix comptent, tels qu'Hyperliquid les écrit. */
const candles = (...prices: string[]) => prices.map((c) => ({ o: c, h: c, l: c, c }));
const shown = (price: number, ...prices: string[]) =>
  candlePriceFormat(candles(...prices)).formatter(price);

describe('candlePriceFormat', () => {
  // Relevés sur l'API le 2026-12-23 pour xyz:BRENTOIL ; les autres suivent la même grille.
  it.each([
    ['xyz:BRENTOIL', '88.618', '88.618'],
    ['PURR/USDC', '0.07215', '0.07215'],
    ['BTC', '48410.0', '48410'],
    ['a spot token of eight decimals', '0.00001234', '0.00001234'],
  ])('shows a price of %s as the exchange gives it', (_, price, expected) => {
    expect(shown(Number(price), price)).toBe(expected);
  });

  // La règle de l'exchange, celle des ordres : l'écran ne doit pas en montrer une autre. Prix et `szDecimals`
  // relevés sur l'API le 2026-12-23.
  it.each([
    ['BTC', 'perp', 5, ['47137.0', '42489.0']],
    ['ETH', 'perp', 4, ['1521.6', '1446.4']],
    ['DOGE', 'perp', 0, ['0.049582', '0.30693']],
    ['xyz:BRENTOIL', 'perp', 2, ['88.552', '117.58']],
    ['xyz:MU', 'perp', 3, ['772.46', '748.24']],
    ['PURR/USDC', 'spot', 0, ['0.072108', '0.068316']],
    ['HYPE/USDC', 'spot', 2, ['68.258', '97.885']],
  ] as const)('agrees with the price rule of Hyperliquid on %s', (_, type, szDecimals, prices) => {
    const allowed = Math.max(...prices.map((price) => priceDecimals(price, szDecimals, type)));

    expect(shown(1, ...prices)).toBe((1).toFixed(allowed));
  });

  // Hyperliquid retire les zéros de fin : la dernière bougie seule ferait perdre des décimales à l'axe.
  it('takes the decimals of the most precise price, wherever it is', () => {
    expect(shown(88.56, '88.5', '88.621', '88.56')).toBe('88.560');
  });

  it.each(['o', 'h', 'l', 'c'] as const)('looks at every price of a candle: %s', (field) => {
    const candle = { o: '88', h: '88', l: '88', c: '88', [field]: '88.621' };

    expect(candlePriceFormat([candle]).formatter(88.621)).toBe('88.621');
  });

  // Le bot rend des nombres, que l'app réécrit en texte : sous 1e-6, JavaScript y met un exposant.
  it('reads a price written with an exponent', () => {
    expect(shown(1.2e-7, '1.2e-7')).toBe('0.00000012');
  });

  // Une moyenne mobile sur BTC tombe entre deux prix entiers.
  it('rounds what falls between two prices, and never cuts it', () => {
    expect(shown(48410.9, '48410.0')).toBe('48411');
  });

  it('lets the axis place its marks as finely as the prices move', () => {
    expect(candlePriceFormat(candles('88.621')).minMove).toBe(0.001);
    expect(candlePriceFormat(candles('48410.0')).minMove).toBe(1);
  });
});
