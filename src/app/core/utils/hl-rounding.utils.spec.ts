import { formatPrice } from '@syldel/hl-shared-types';
import { roundPrice } from './hl-rounding.utils';

/**
 * Le prix qui part dans un ordre. Le gateway tronque ce qu'il reçoit sans le dire : ce qui part d'ici doit
 * donc déjà être sur la grille. Les attendus sont calculés à la main d'après la doc « Tick and lot size » :
 * cinq chiffres significatifs, `6 − szDecimals` décimales en perp et `8 − szDecimals` en spot, un entier
 * toujours permis.
 */
describe('roundPrice', () => {
  const perp = (px: string | number, szDecimals: number) => roundPrice(px, szDecimals, false);
  const spot = (px: string | number, szDecimals: number) => roundPrice(px, szDecimals, true);

  it('goes to the nearest price of the grid, on a standard market and on a HIP-3 one', () => {
    expect(perp('1521.66', 4)).toBe('1521.7'); // ETH
    expect(perp('48410.4', 5)).toBe('48410'); // BTC
    expect(perp('88.5525', 2)).toBe('88.553'); // xyz:BRENTOIL
    expect(perp('772.464', 3)).toBe('772.46'); // xyz:MU
  });

  // La copie de l'app ramenait ces prix à cinq chiffres : 123460, soit 3 $ de plus que la saisie.
  it('keeps every digit of a whole price: an integer is always allowed', () => {
    expect(perp('123456', 5)).toBe('123456');
    expect(perp('123456.7', 5)).toBe('123457');
  });

  // Deux arrondis de suite : 0,687347 devenait 0,68735, puis 0,6874.
  it('rounds once: the decimals the market does not take never push the last one up', () => {
    expect(perp(0.687347339, 2)).toBe('0.6873');
  });

  it('gives a spot price its two more decimals', () => {
    expect(perp('0.123456', 2)).toBe('0.1235');
    expect(spot('0.123456', 2)).toBe('0.12346');
    expect(spot('0.00001234567', 0)).toBe('0.00001235');
  });

  it('writes a price the way the exchange takes it: no trailing zero, no exponent', () => {
    expect(perp('80000.0', 5)).toBe('80000');
    expect(perp(2414.5 * 1.005, 2)).toBe('2426.6');
    expect(spot(0.0000005, 0)).toBe('0.0000005');
  });

  // L'invariant du gateway (`docs/tick-and-lot-size.md`) : sinon l'app ignore ce qu'elle a posé.
  it.each([
    ['1521.66', 4, 'perp'],
    ['88.5525', 2, 'perp'],
    ['99999.6', 5, 'perp'],
    ['0.99996', 2, 'perp'],
    ['0.0721084', 0, 'spot'],
  ] as const)('leaves the gateway nothing to cut from %s', (px, szDecimals, type) => {
    const sent = roundPrice(px, szDecimals, type === 'spot');

    expect(formatPrice(sent, szDecimals, type)).toBe(sent);
  });

  // Ces prix partaient à « 0 » ou à « NaN », et c'est le gateway qui les refusait.
  it.each([
    ['under the smallest step', '0.0000004', 0],
    ['under the smallest step of a coarse market', '0.03', 5],
    ['zero', '0', 2],
    ['negative', '-12.5', 2],
    ['empty', '', 2],
    ['not a number', NaN, 2],
    ['only readable at its start', '88,5', 2],
  ])('has no price to give when it is %s', (_, px, szDecimals) => {
    expect(perp(px, szDecimals)).toBe('');
  });
});
