import { entryMinimumWarning, ratioAmount } from './ratio-amount.util';

/**
 * Le contrat : la somme affichée est celle que le gateway engagerait, et un montant qu'il
 * refuserait ne passe pas pour une somme investie.
 */
describe('ratioAmount', () => {
  // 200 $ au total dont 150 engagés : le gateway dimensionne sur 200, pas sur les 50 disponibles.
  it('applies the ratio to the total capital, as the gateway does, not to what is left', () => {
    const capital = { status: 'ok', asset: 'USDC', amount: 50, total: 200 } as const;

    expect(ratioAmount(capital, 25)).toBe(50);
  });

  it('gives no amount without a ratio', () => {
    expect(ratioAmount({ status: 'ok', asset: 'USDC', amount: 200, total: 200 }, 0)).toBeNull();
  });

  // « Pas lu » n'est pas « zéro » : `describeCapitalGap` dit alors pourquoi.
  it('gives no amount when the capital could not be read', () => {
    expect(ratioAmount(null, 25)).toBeNull();
    expect(ratioAmount({ status: 'unavailable' }, 25)).toBeNull();
    expect(ratioAmount({ status: 'no-balance-entry', asset: 'USDC' }, 25)).toBeNull();
  });
});

describe('entryMinimumWarning', () => {
  it('says every entry would be refused under the minimum', () => {
    expect(entryMinimumWarning(2.14)).toContain('every entry of the bot would be refused');
  });

  // Le gateway compare avec `lte` : dix dollars tout juste sont refusés aussi.
  it('counts the minimum itself as refused', () => {
    expect(entryMinimumWarning(10)).toContain('every entry of the bot would be refused');
  });

  // Exemple au pas de 0,01 et au prix de 83 $ : 10,30 $ donnent 0,12 unité, soit 9,96 $.
  it('warns just above the minimum, where rounding the size down can cross it', () => {
    expect(entryMinimumWarning(10.3)).toContain('can be refused');
    expect(entryMinimumWarning(10.99)).toContain('can be refused');
  });

  it('says nothing from $11 on, nor without an amount', () => {
    expect(entryMinimumWarning(11)).toBeNull();
    expect(entryMinimumWarning(20.31)).toBeNull();
    expect(entryMinimumWarning(null)).toBeNull();
  });
});
