import { orderEntryShares } from './order-entry-shares.util';

/** Une ligne de formulaire : seuls ces trois champs comptent. */
const row = (sizePercent: number | string, condition?: unknown, enabled = true) => ({
  sizePercent,
  enabled,
  carried: { condition },
});
const CONDITION = { type: 'logical', operator: 'AND', conditions: [] };

describe('orderEntryShares', () => {
  // Sans condition, ils sont tous posés ensemble ; avec, l'app ne sait pas s'ils le seront.
  it('counts apart the entries a condition commands', () => {
    expect(orderEntryShares([row(40), row(100, CONDITION), row(100, CONDITION)])).toEqual({
      always: 40,
      conditional: 200,
    });
  });

  it('leaves out an entry that is off, with or without a condition', () => {
    expect(orderEntryShares([row(100, undefined, false), row(100, CONDITION, false)])).toEqual({
      always: 0,
      conditional: 0,
    });
  });

  // Le bot lit `null` comme une absence : l'entrée est toujours posée (types partagés 0.61.0).
  it('counts a null condition as none', () => {
    expect(orderEntryShares([row(60, null)])).toEqual({ always: 60, conditional: 0 });
  });

  // Un champ saisi rend une chaîne : « 60 » + « 50 » ne doit pas valoir « 6050 ». Vidé, il vaut 0.
  it('adds the sizes typed in the form as numbers, an empty one as nothing', () => {
    expect(orderEntryShares([row('60'), row('50'), row('')]).always).toBe(110);
  });
});
