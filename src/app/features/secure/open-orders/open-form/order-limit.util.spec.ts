import {
  isLimitOnWrongSide,
  isStopLimitTight,
  stopLimitSpread,
  STOP_LIMIT_TIGHT_BELOW,
  limitFromTrigger,
  isBelowOrderMinimum,
  isPositivePrice,
  orderPricesReady,
  minimumOrderSize,
  notionalPrice,
  sentSize,
  settledPrice,
  settledSize,
  unwritablePriceRefusal,
  type LimitFromTriggerInput,
} from './order-limit.util';

const create = (overrides: Partial<LimitFromTriggerInput> = {}): LimitFromTriggerInput => ({
  original: null,
  orderKind: 'trigger',
  triggerPx: '81000',
  isMarket: false,
  tpsl: 'sl',
  isBuy: false,
  szDecimals: 3,
  isSpot: false,
  ...overrides,
});

describe('limitFromTrigger', () => {
  describe('creating a trigger order', () => {
    it('puts the stop loss limit 5 % below the trigger for a sell', () => {
      expect(limitFromTrigger(create({ tpsl: 'sl', isBuy: false }))).toBe('76950');
    });

    it('puts it 5 % above for a buy', () => {
      expect(limitFromTrigger(create({ tpsl: 'sl', isBuy: true }))).toBe('85050');
    });

    it('uses the tight 1.5 % for a take profit, same direction', () => {
      expect(limitFromTrigger(create({ tpsl: 'tp', isBuy: false }))).toBe('79785');
      expect(limitFromTrigger(create({ tpsl: 'tp', isBuy: true }))).toBe('82215');
    });

    it('uses 10 % for a market trigger, the slippage bound', () => {
      // 81000 × 0,9 = 72900 exactement ; une vente est relevée d'un tick (voir `marketTriggerBound`).
      expect(limitFromTrigger(create({ isMarket: true, isBuy: false }))).toBe('72901');
      expect(limitFromTrigger(create({ isMarket: true, isBuy: true }))).toBe('89100');
    });

    it('rounds like the exchange: five significant figures, decimals capped by the size decimals', () => {
      expect(limitFromTrigger(create({ triggerPx: '100', tpsl: 'tp', isBuy: true }))).toBe('101.5');
    });

    // `String(parseFloat(…))` écrivait 9.5e-7, que le gateway refuse, et « NaN » quand il n'y a pas de prix.
    it('writes a very small limit in full, and proposes nothing when the grid cannot write it', () => {
      const spot = { szDecimals: 0, isSpot: true };

      expect(limitFromTrigger(create({ ...spot, triggerPx: '0.000001' }))).toBe('0.00000095');
      expect(limitFromTrigger(create({ triggerPx: '0.0001', szDecimals: 5 }))).toBe('');
    });
  });

  describe('modifying an existing order', () => {
    const original = { triggerPx: '81000', isMarket: false, tpsl: 'sl' as const, limitPx: '80000' };

    // La ligne qui manquait : sans elle, c'est ce test qui tombe.
    it("keeps the order's own limit while it is as it was opened — it is shown as it is", () => {
      expect(limitFromTrigger(create({ original }))).toBe('80000');
    });

    // Remettre le déclencheur à sa valeur doit rendre le limite d'origine, pas laisser celui
    // dérivé de la saisie intermédiaire.
    it("gives the order's own limit back when the trigger returns to its original value", () => {
      const edited = limitFromTrigger(create({ original, triggerPx: '82000' }));
      expect(edited).toBe('77900');
      expect(limitFromTrigger(create({ original, triggerPx: '81000' }))).toBe('80000');
    });

    // Le garde ne doit PAS tout couper : changer le déclencheur faisait suivre le limite, et
    // ce comportement était utilisé. Un premier garde le supprimait — mesuré le 2026-10-16.
    it('follows again once the user changes the trigger', () => {
      expect(limitFromTrigger(create({ original, triggerPx: '82000' }))).toBe('77900');
    });

    it('follows when the user switches to a market trigger', () => {
      expect(limitFromTrigger(create({ original, isMarket: true }))).toBe('72901');
    });

    it('follows when the user switches between stop loss and take profit', () => {
      expect(limitFromTrigger(create({ original, tpsl: 'tp' }))).toBe('79785');
    });

    it('compares the trigger as typed: the same text is not a change', () => {
      expect(limitFromTrigger(create({ original, triggerPx: '81000' }))).toBe('80000');
    });
  });

  describe('when there is nothing to derive from', () => {
    it('does nothing for a plain limit order', () => {
      expect(limitFromTrigger(create({ orderKind: 'limit' }))).toBeNull();
    });

    // Un limite resté d'un déclencheur précédent serait celui d'un autre ordre.
    it.each([
      ['empty', ''],
      ['zero', '0'],
      ['text', 'abc'],
      ['negative', '-5'],
    ])('proposes an empty limit for a trigger price that is %s', (_label, triggerPx) => {
      expect(limitFromTrigger(create({ triggerPx }))).toBe('');
    });
  });
});

describe('orderPricesReady', () => {
  const ready = { orderKind: 'limit' as const, limitPx: '81000', triggerPx: '' };

  it('is ready for a limit order with a limit price, no trigger needed', () => {
    expect(orderPricesReady(ready)).toBe(true);
  });

  it.each([
    ['empty', ''],
    ['zero', '0'],
    ['text', 'abc'],
    ['negative', '-1'],
  ])('is not ready when the limit price is %s', (_label, limitPx) => {
    expect(orderPricesReady({ ...ready, limitPx })).toBe(false);
  });

  it('needs the trigger as well for a trigger order', () => {
    const trigger = { ...ready, orderKind: 'trigger' as const };
    expect(orderPricesReady({ ...trigger, triggerPx: '' })).toBe(false);
    expect(orderPricesReady({ ...trigger, triggerPx: '80000' })).toBe(true);
  });

  it('needs the limit price of a trigger order too: a trigger alone is not an order', () => {
    expect(orderPricesReady({ orderKind: 'trigger', limitPx: '', triggerPx: '80000' })).toBe(false);
  });
});

describe('isPositivePrice', () => {
  it.each(['1', '0.0001', '81000.5'])('accepts %s', (text) => {
    expect(isPositivePrice(text)).toBe(true);
  });

  it.each(['', '0', '-3', 'abc', 'NaN', 'Infinity'])('refuses "%s"', (text) => {
    expect(isPositivePrice(text)).toBe(false);
  });
});

describe('isLimitOnWrongSide', () => {
  it('flags a buy whose limit is below its trigger', () => {
    expect(isLimitOnWrongSide({ isBuy: true, limitPx: '80000', triggerPx: '81000' })).toBe(true);
  });

  it('flags a sell whose limit is above its trigger', () => {
    expect(isLimitOnWrongSide({ isBuy: false, limitPx: '82000', triggerPx: '81000' })).toBe(true);
  });

  it('accepts the worst price on the accepting side', () => {
    expect(isLimitOnWrongSide({ isBuy: true, limitPx: '82000', triggerPx: '81000' })).toBe(false);
    expect(isLimitOnWrongSide({ isBuy: false, limitPx: '80000', triggerPx: '81000' })).toBe(false);
  });

  it('accepts a limit equal to the trigger', () => {
    expect(isLimitOnWrongSide({ isBuy: true, limitPx: '81000', triggerPx: '81000' })).toBe(false);
    expect(isLimitOnWrongSide({ isBuy: false, limitPx: '81000', triggerPx: '81000' })).toBe(false);
  });

  it.each([
    ['limit empty', '', '81000'],
    ['trigger empty', '80000', ''],
    ['limit unreadable', 'abc', '81000'],
  ])(
    'says nothing when a price is missing (%s): the missing price blocks on its own',
    (_l, limitPx, triggerPx) => {
      expect(isLimitOnWrongSide({ isBuy: true, limitPx, triggerPx })).toBe(false);
    },
  );
});

/**
 * Un Stop Loss limite au limite trop serré se déclenche sans s'exécuter : mesuré le 2026-10-18 sur
 * ETH, limite égal au déclencheur, ordre resté au carnet 826 secondes avec la position ouverte.
 */
describe('stopLimitSpread', () => {
  it('measures the limit from the trigger, on the side where the limit is worse', () => {
    // Une vente accepte de recevoir moins : le limite est SOUS le déclencheur.
    expect(stopLimitSpread({ isBuy: false, limitPx: '95', triggerPx: '100' })).toBeCloseTo(0.05);
    // Un achat accepte de payer plus : le limite est AU-DESSUS.
    expect(stopLimitSpread({ isBuy: true, limitPx: '105', triggerPx: '100' })).toBeCloseTo(0.05);
  });

  it('is zero when the limit equals the trigger, and negative on the wrong side', () => {
    expect(stopLimitSpread({ isBuy: false, limitPx: '100', triggerPx: '100' })).toBe(0);
    expect(stopLimitSpread({ isBuy: false, limitPx: '101', triggerPx: '100' })).toBeLessThan(0);
  });

  it.each([
    ['limit empty', '', '100'],
    ['trigger empty', '95', ''],
    ['unreadable', 'abc', '100'],
  ])('has no spread when a price is unusable (%s)', (_label, limitPx, triggerPx) => {
    expect(stopLimitSpread({ isBuy: false, limitPx, triggerPx })).toBeNull();
  });
});

describe('isStopLimitTight', () => {
  const tight = {
    orderKind: 'trigger' as const,
    tpsl: 'sl' as const,
    isMarket: false,
    isBuy: false,
    limitPx: '2377.0',
    triggerPx: '2377.0',
  };

  it('flags a stop loss limit whose limit equals its trigger: the measured case', () => {
    expect(isStopLimitTight(tight)).toBe(true);
  });

  it('flags a limit a few tenths of a percent from the trigger', () => {
    expect(isStopLimitTight({ ...tight, limitPx: '2371.0' })).toBe(true); // 0,25 %
  });

  it('accepts the default 5 % spread, and anything from 1 % up', () => {
    expect(isStopLimitTight({ ...tight, limitPx: '2258.15' })).toBe(false); // 5 %
    expect(isStopLimitTight({ ...tight, triggerPx: '100', limitPx: '99' })).toBe(false);
    expect(STOP_LIMIT_TIGHT_BELOW).toBe(0.01);
  });

  it('does the same for a buy that closes a short', () => {
    expect(isStopLimitTight({ ...tight, isBuy: true })).toBe(true);
    expect(isStopLimitTight({ ...tight, isBuy: true, triggerPx: '100', limitPx: '105' })).toBe(
      false,
    );
  });

  it('says nothing for a take profit: a tight limit keeps the target price, and protects nothing', () => {
    expect(isStopLimitTight({ ...tight, tpsl: 'tp' })).toBe(false);
  });

  it('says nothing for a market trigger: the exchange ignores p and applies its own 10 % bound', () => {
    expect(isStopLimitTight({ ...tight, isMarket: true })).toBe(false);
  });

  it('says nothing for a limit order, and nothing while a price is missing', () => {
    expect(isStopLimitTight({ ...tight, orderKind: 'limit' })).toBe(false);
    expect(isStopLimitTight({ ...tight, limitPx: '' })).toBe(false);
    expect(isStopLimitTight({ ...tight, triggerPx: '' })).toBe(false);
  });
});

describe('notionalPrice', () => {
  const base = {
    orderKind: 'trigger' as const,
    limitPx: '64621',
    triggerPx: '71800',
    currentPrice: 72879,
  };

  // Mesuré le 2026-11-12 : jugé à la borne de 10 %, ce stop affichait 9,69 $ et était bloqué ; le
  // même genre de stop (borne 9,65 $) a été accepté par Hyperliquid à la pose ; un autre (9,01 $ à
  // la borne, 10,01 $ au déclencheur) s'est déclenché et a été rempli (voir `notionalPrice`).
  it('values a market trigger at its trigger, not at the 10 % slippage bound', () => {
    expect(notionalPrice(base)).toBe(71800);
    expect(0.00015 * notionalPrice(base)!).toBeGreaterThan(10);
  });

  // Mesuré le 2026-11-13 (604013908327) : un Stop Limit de 10,18 $ à son déclencheur et 9,67 $ à
  // son prix limite s'est déclenché et a été rempli. Hyperliquid ne le juge pas à son prix limite.
  it('values a limit trigger at its trigger too, not at its limit price', () => {
    const stopLimit = { ...base, limitPx: '1860.1', triggerPx: '1958' };
    expect(notionalPrice(stopLimit)).toBe(1958);
    expect(0.0052 * notionalPrice(stopLimit)!).toBeGreaterThan(10);
  });

  it('values a limit order at its limit price, and falls back to the market without one', () => {
    expect(notionalPrice({ ...base, orderKind: 'limit', limitPx: '72000' })).toBe(72000);
    expect(notionalPrice({ ...base, orderKind: 'limit', limitPx: '' })).toBe(72879);
  });

  it('values a market order at the market', () => {
    expect(notionalPrice({ ...base, orderKind: 'market' })).toBe(72879);
  });

  it('has no price when nothing is known', () => {
    expect(notionalPrice({ ...base, triggerPx: '', currentPrice: null })).toBeNull();
  });
});

describe('isBelowOrderMinimum', () => {
  // La fermeture mesurée le 2026-11-12 : vente reduce-only de 0,00013 BTC (9,28 $) sur un long de
  // 0,00013, acceptée au carnet puis remplie.
  const fullClose = {
    usd: 9.28,
    orderKind: 'limit' as const,
    reduceOnly: true,
    isBuy: false,
    sz: 0.00013,
    position: { isBuy: true, sz: 0.00013 },
  };

  it('lets 10 $ and more through', () => {
    expect(isBelowOrderMinimum({ ...fullClose, usd: 10, reduceOnly: false })).toBe(false);
  });

  it('blocks an ordinary order under 10 $', () => {
    expect(isBelowOrderMinimum({ ...fullClose, reduceOnly: false, position: null })).toBe(true);
  });

  it('lets a reduce-only close of the whole position through, limit or market', () => {
    expect(isBelowOrderMinimum(fullClose)).toBe(false);
    expect(isBelowOrderMinimum({ ...fullClose, orderKind: 'market' })).toBe(false);
  });

  // Mesuré : une fermeture partielle sous 10 $ est refusée (2,2 $ et 9,29 $).
  it('blocks a partial reduce-only close under 10 $', () => {
    expect(isBelowOrderMinimum({ ...fullClose, sz: 0.0001 })).toBe(true);
  });

  it('blocks a full-size order that is not reduce-only, or on the side of the position', () => {
    expect(isBelowOrderMinimum({ ...fullClose, reduceOnly: false })).toBe(true);
    expect(isBelowOrderMinimum({ ...fullClose, isBuy: true })).toBe(true);
  });

  // Non mesuré : l'exécution d'un stop qui vaut moins de 10 $ à son déclencheur.
  it('keeps blocking a trigger under 10 $, even on the whole position', () => {
    expect(isBelowOrderMinimum({ ...fullClose, orderKind: 'trigger' })).toBe(true);
  });

  it('blocks when the position is unknown: no exemption on a guess', () => {
    expect(isBelowOrderMinimum({ ...fullClose, position: null })).toBe(true);
  });

  it('says nothing without a value', () => {
    expect(isBelowOrderMinimum({ ...fullClose, usd: null })).toBe(false);
  });
});

describe('sentSize', () => {
  // Relevé le 2026-11-13 : la saisie 0.005045 ETH (4 décimales) part en 0,0050, soit 9,91 $ à 1 982.
  it('is the typed size rounded to the pair precision, as it is sent', () => {
    expect(sentSize('0.005045', 4)).toBe(0.005);
    expect(sentSize('0.005084', 4)).toBe(0.0051);
    expect(sentSize('0.00014', 5)).toBe(0.00014);
  });

  it('is not a number when nothing readable was typed', () => {
    expect(sentSize('', 4)).toBeNaN();
  });
});

describe('unwritablePriceRefusal', () => {
  const typed = {
    orderKind: 'trigger' as const,
    limitPx: '84.1',
    triggerPx: '88.5',
    szDecimals: 2,
    isSpot: false,
  };

  it('says nothing of prices the market can take, even off its grid: those are rounded', () => {
    expect(unwritablePriceRefusal(typed)).toBeNull();
    expect(unwritablePriceRefusal({ ...typed, triggerPx: '88.55251' })).toBeNull();
  });

  it('names the price at fault, as typed, and what the market takes', () => {
    expect(unwritablePriceRefusal({ ...typed, triggerPx: '0.00001' })).toBe(
      'The trigger price "0.00001" cannot be sent: this market takes a plain number above zero, with at most 4 decimals.',
    );
    expect(unwritablePriceRefusal({ ...typed, limitPx: '1e-5' })).toContain('limit price "1e-5"');
  });

  it('counts the two more decimals of a spot market', () => {
    const small = { ...typed, orderKind: 'limit' as const, limitPx: '0.00001' };

    expect(unwritablePriceRefusal(small)).toContain('at most 4 decimals');
    expect(unwritablePriceRefusal({ ...small, isSpot: true })).toBeNull();
  });

  it('only judges the prices the order carries', () => {
    expect(unwritablePriceRefusal({ ...typed, orderKind: 'limit', triggerPx: '' })).toBeNull();
    expect(unwritablePriceRefusal({ ...typed, orderKind: 'market', limitPx: '' })).toBeNull();
  });
});

describe('settledPrice', () => {
  it('is the price that will be sent, on the grid of the market', () => {
    expect(settledPrice('85.5525', 2, false)).toBe('85.553');
    expect(settledPrice('47162.4', 5, false)).toBe('47162');
    expect(settledPrice('0.12346', 2, false)).toBe('0.1235');
    expect(settledPrice('0.12346', 2, true)).toBe('0.12346');
  });

  // `limitFromTrigger` compare des textes : « 80000 » pour « 80000.0 » passerait pour une saisie.
  it('keeps the writing of a price that is sent as it is', () => {
    expect(settledPrice('80000.0', 5, false)).toBe('80000.0');
    expect(settledPrice('85.50', 2, false)).toBe('85.50');
  });

  it.each(['', '0.00001', '0', '-3'])(
    'leaves "%s" alone: there is no price to put there',
    (typed) => {
      expect(settledPrice(typed, 2, false)).toBe(typed);
    },
  );
});

describe('settledSize', () => {
  it('is the size that will be sent, down to a zero that nobody can miss', () => {
    expect(settledSize('0.1234', 2)).toBe('0.12');
    expect(settledSize('0.001', 2)).toBe('0.00');
  });

  it('keeps the writing of a size that is sent as it is, and an empty field empty', () => {
    expect(settledSize('0.5', 2)).toBe('0.5');
    expect(settledSize('', 2)).toBe('');
  });
});

describe('minimumOrderSize', () => {
  it('rounds up, so the default never falls under 10 $ once sent', () => {
    // 10 / 1982 = 0,0050454… : au plus proche 0,0050 (9,91 $), au-dessus 0,0051 (10,11 $).
    expect(minimumOrderSize(1982, 4)).toBe('0.0051');
    expect(0.0051 * 1982).toBeGreaterThanOrEqual(10);
  });

  it('does not round up an exact size through float noise', () => {
    expect(minimumOrderSize(2000, 4)).toBe('0.0050');
    expect(minimumOrderSize(100000, 5)).toBe('0.00010');
  });

  it('works for a whole-unit pair', () => {
    expect(minimumOrderSize(3.7, 0)).toBe('3');
  });
});
