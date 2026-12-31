import { blockedReason, type BlockedReasonInput } from './blocked-reason.util';

/** Un achat limite de 0,001 BTC que rien ne bloque : chaque test n'en change qu'un trait. */
const READY: BlockedReasonInput = {
  isModify: false,
  coin: 'BTC',
  isPerp: true,
  usesBuySell: false,
  marketData: 'ok',
  marketMeta: 'ok',
  orderKind: 'limit',
  isBuy: true,
  tpsl: 'sl',
  limitPx: '80000',
  triggerPx: '',
  typedSz: '0.001',
  sentSz: 0.001,
  unwritablePrice: null,
  typedSlippage: '1',
  slippageInvalid: false,
  checkingPosition: false,
  priceOnWrongSide: false,
  limitOnWrongSide: false,
  belowMinimum: false,
  protectionRefused: false,
};
const blocked = (changes: Partial<BlockedReasonInput>) => blockedReason({ ...READY, ...changes });
const reason = (changes: Partial<BlockedReasonInput>) => blocked(changes)?.text ?? null;

describe('blockedReason', () => {
  it('has nothing to say about an order that can go', () => {
    expect(reason({})).toBeNull();
    expect(reason({ orderKind: 'market', limitPx: '' })).toBeNull();
    expect(reason({ orderKind: 'trigger', triggerPx: '81000' })).toBeNull();
  });

  it('asks for an asset before anything else', () => {
    expect(reason({ coin: '', limitPx: '', typedSz: '', sentSz: NaN })).toBe(
      'To place this order: choose an asset.',
    );
  });

  // La cause et « Retry » sont dans le bandeau du haut : la phrase y renvoie, elle ne les redit pas.
  it.each(['unavailable', 'unsupported'] as const)(
    'points at the notice above when the price is %s',
    (marketData) => {
      expect(reason({ marketData })).toContain('see the message at the top of this form');
    },
  );

  it.each(['missing', 'unsupported', 'unavailable'] as const)(
    'points at the notice above when the grid is %s',
    (marketMeta) => {
      expect(reason({ marketMeta })).toContain('see the message at the top of this form');
    },
  );

  // Ce court état n'a pas de bandeau en haut : y renvoyer enverrait chercher un message absent.
  it('says it is reading the market while the grid loads', () => {
    expect(reason({ marketMeta: 'loading' })).toBe('Reading the market…');
  });

  it.each(['', '0', '-1', 'abc'])('asks for a limit price when it is "%s"', (limitPx) => {
    expect(reason({ limitPx })).toBe('To place this order: enter a limit price.');
  });

  // Le limite d'un déclencheur en est dérivé : demander le limite d'abord ferait saisir le mauvais champ.
  it('asks a trigger order for its trigger first, then for its limit', () => {
    expect(reason({ orderKind: 'trigger', triggerPx: '', limitPx: '' })).toBe(
      'To place this order: enter a trigger price.',
    );
    expect(reason({ orderKind: 'trigger', triggerPx: '81000', limitPx: '' })).toBe(
      'To place this order: enter a limit price.',
    );
  });

  // `NaN <= 0` est faux : une taille vide passait, et partait en « NaN » (mesuré le 2026-12-31).
  it.each([
    ['', NaN],
    ['abc', NaN],
    ['0', 0],
    ['-1', -1],
  ])('asks for a size when it is "%s"', (typedSz, sentSz) => {
    expect(reason({ typedSz, sentSz })).toBe('To place this order: enter a size.');
    expect(reason({ orderKind: 'market', typedSz, sentSz })).toBe(
      'To place this order: enter a size.',
    );
  });

  // « Enter a size » sur un champ rempli n'expliquerait rien.
  it('says when a typed size rounds to nothing on this market', () => {
    expect(reason({ typedSz: '0.000001', sentSz: 0 })).toBe(
      'This size rounds to 0 on this market: enter a larger one.',
    );
  });

  it.each([
    [{ isBuy: true }, 'The limit price of a long must not be above the market.'],
    [{ isBuy: false }, 'The limit price of a short must not be below the market.'],
    [{ isBuy: true, usesBuySell: true }, 'The limit price of a buy must not be above the market.'],
    [
      { isBuy: false, usesBuySell: true },
      'The limit price of a sell must not be below the market.',
    ],
  ])('says which side of the market a limit must be on: %o', (changes, text) => {
    expect(reason({ ...changes, priceOnWrongSide: true })).toBe(text);
  });

  // Un achat ferme un short : son stop est au-dessus, son take profit en dessous. L'inverse pour une vente.
  it.each([
    ['sl', true, 'This Stop Loss must trigger above the market.'],
    ['sl', false, 'This Stop Loss must trigger below the market.'],
    ['tp', true, 'This Take Profit must trigger below the market.'],
    ['tp', false, 'This Take Profit must trigger above the market.'],
  ] as const)('says where a %s must trigger when it is a buy (%s)', (tpsl, isBuy, text) => {
    const trigger = { orderKind: 'trigger', triggerPx: '81000' } as const;
    expect(reason({ ...trigger, tpsl, isBuy, priceOnWrongSide: true })).toBe(text);
  });

  it('says which side of its trigger a limit must be on', () => {
    const trigger = { orderKind: 'trigger', triggerPx: '81000', limitOnWrongSide: true } as const;
    expect(reason({ ...trigger, isBuy: true })).toBe(
      'The limit price must be at or above the trigger price.',
    );
    expect(reason({ ...trigger, isBuy: false })).toBe(
      'The limit price must be at or below the trigger price.',
    );
  });

  // Un prix sous le plus petit pas donne aussi un ordre minuscule : le minimum de 10 $ cacherait la cause.
  it('names a price the market cannot write rather than the minimum it also breaks', () => {
    expect(reason({ unwritablePrice: 'cannot be sent', belowMinimum: true })).toBe(
      'cannot be sent',
    );
  });

  it('names the exchange minimum, for the order and for a protective order', () => {
    expect(reason({ belowMinimum: true })).toBe('Hyperliquid refuses an order under 10 $.');
    expect(reason({ protectionRefused: true })).toContain('A protective order is under 10 $');
  });

  it('gives the reasons that only a market order has', () => {
    const market = { orderKind: 'market', limitPx: '' } as const;
    expect(reason({ ...market, isPerp: false })).toContain('only available on a perp market');
    expect(reason({ ...market, slippageInvalid: true })).toBe(
      'The max slippage must be between 0.05 % and 10 %.',
    );
    expect(reason({ ...market, checkingPosition: true })).toBe('Re-reading the position…');
  });

  // La règle des messages : gris quand rien n'est faux, rouge quand une valeur l'est. Un champ encore vide
  // en rouge reprocherait une faute avant la saisie, et le jaune veut dire « tu peux continuer ».
  describe('its tone', () => {
    const market = { orderKind: 'market', limitPx: '' } as const;

    it.each<[string, Partial<BlockedReasonInput>]>([
      ['no asset', { coin: '' }],
      ['no limit price', { limitPx: '' }],
      ['no trigger price', { orderKind: 'trigger', triggerPx: '' }],
      ['no size', { typedSz: '', sentSz: NaN }],
      ['no slippage', { ...market, typedSlippage: '', slippageInvalid: true }],
    ])('is neutral when something is missing: %s', (_label, changes) => {
      expect(blocked(changes)).toMatchObject({ tone: 'info' });
      expect(blocked(changes)?.busy).toBeFalsy();
    });

    it.each<[string, Partial<BlockedReasonInput>]>([
      ['the price could not be read', { marketData: 'unavailable' }],
      ['the grid could not be read', { marketMeta: 'missing' }],
      ['a market order on a spot', { ...market, isPerp: false }],
      ['slippage out of bounds', { ...market, typedSlippage: '20', slippageInvalid: true }],
      ['a size that rounds to 0', { typedSz: '0.000001', sentSz: 0 }],
      ['a price the market cannot write', { unwritablePrice: 'cannot be sent' }],
      ['the wrong side of the market', { priceOnWrongSide: true }],
      ['the wrong side of the trigger', { limitOnWrongSide: true }],
      ['under the minimum', { belowMinimum: true }],
      ['a protection under the minimum', { protectionRefused: true }],
    ])('is an error when a value is wrong or unreadable: %s', (_label, changes) => {
      expect(blocked(changes)).toMatchObject({ tone: 'danger' });
    });

    it.each<[string, Partial<BlockedReasonInput>]>([
      ['the grid', { marketMeta: 'loading' }],
      ['the position', { ...market, checkingPosition: true }],
    ])('is neutral, and shown as waiting, while the app reads %s', (_label, changes) => {
      expect(blocked(changes)).toMatchObject({ tone: 'info', busy: true });
    });
  });

  it('speaks of an update when the order already exists', () => {
    expect(reason({ isModify: true, typedSz: '', sentSz: NaN })).toBe(
      'To update this order: enter a size.',
    );
  });

  // Le glissement n'est pas à l'écran d'un ordre limite : il ne doit pas le bloquer.
  it('ignores the market-only checks on a limit order', () => {
    expect(reason({ isPerp: false, slippageInvalid: true, checkingPosition: true })).toBeNull();
  });
});
