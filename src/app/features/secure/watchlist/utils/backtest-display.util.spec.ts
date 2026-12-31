import type {
  BacktestEntryCause,
  BacktestEntryGroup,
  BacktestExitCause,
  BacktestExitLeg,
  BacktestFees,
  BacktestReport,
  BacktestStats,
  IExchangeStrategy,
  LogicalGroup,
  RuleNode,
} from '@syldel/trading-shared-types';
import {
  backtestLimits,
  blockOrderKinds,
  blockSides,
  drawdownWindow,
  ENTRY_GROUP_MIN_TRADES,
  entryBranchNames,
  entryGroupTables,
  equityLines,
  formatDuration,
  formatPercent,
  formatPriceForDisplay,
  holdGap,
  lateStartLines,
  lateStartNote,
  measuredPeriod,
  measuredSpan,
  percentTone,
  positionHow,
  simulationNotes,
  tradeFocusRange,
  underwaterWindow,
} from './backtest-display.util';

/**
 * L'écran n'a pas le droit de recalculer le rapport du bot ; il choisit quoi
 * montrer. Chaque test fixe un de ces choix, là où un mauvais choix ferait lire
 * autre chose que ce que le bot a rapporté.
 */
const H = 3_600_000;

function stats(overrides: Partial<BacktestStats> = {}): BacktestStats {
  return {
    trades: 0,
    latentEntries: 0,
    exitsByReason: { signal: 0, 'stop-loss': 0, 'take-profit': 0 },
    decidedByConvention: 0,
    wins: 0,
    losses: 0,
    breakeven: 0,
    winRatePercent: null,
    payoffRatio: null,
    realizedGrossPercent: 0,
    realizedNetPercent: 0,
    unrealizedGrossPercent: 0,
    unrealizedNetPercent: 0,
    maxDrawdown: { depthPercent: 0, peakTime: null, troughTime: null },
    maxDrawdownIntrabar: { depthPercent: 0, peakTime: null, troughTime: null },
    currentDrawdown: { depthPercent: 0, peakTime: null },
    ...overrides,
  };
}

function report(overrides: Partial<BacktestReport> = {}): BacktestReport {
  return {
    from: H,
    to: 2 * H,
    lateStart: null,
    // Paliers de base, écrits en clair : un test ne gagne rien à relire la
    // constante du paquet, et il dirait alors la même chose qu'elle.
    fees: { maker: 0.00015, taker: 0.00045 },
    simulation: { blockedExits: 0 },
    long: stats(),
    short: stats(),
    total: stats(),
    // L'achat-conservation : la référence à battre, plate par défaut pour que
    // les tests qui ne la regardent pas ne la lisent pas non plus.
    hold: {
      returnPercent: 0,
      maxDrawdown: { depthPercent: 0, peakTime: null, troughTime: null },
      maxDrawdownIntrabar: { depthPercent: 0, peakTime: null, troughTime: null },
      currentDrawdown: { depthPercent: 0, peakTime: null },
    },
    exposurePercent: 0,
    trades: [],
    byEntryCause: [],
    openPositions: [],
    carriedIn: [],
    equity: [
      { time: H, long: 1, short: 2, total: 3, hold: 0 },
      { time: 2 * H, long: 4, short: 5, total: 9, hold: 0 },
    ],
    anomalies: [],
    ...overrides,
  };
}

/**
 * Hyperliquid ne garde que les 5 000 dernières bougies d'un intervalle. Mesuré le 2026-12-31 en 3M/15m :
 * l'écran annonçait 90 jours et n'en mesurait que 52, sans un mot. Depuis les types partagés 0.62.0 le
 * rapport le dit (`lateStart`), et l'écran n'a pas le droit de le taire.
 */
describe('a measure that starts later than requested', () => {
  const DAY = 24 * H;
  const FIRST = new Date('2026-11-09T15:30').getTime();
  const START = FIRST + DAY;
  const END = START + 50 * DAY;
  const late = (overrides: Partial<BacktestReport> = {}) =>
    report({
      from: START,
      to: END,
      lateStart: { requestedFrom: END - 90 * DAY, firstCandle: FIRST, warmupCandles: 22 },
      ...overrides,
    });

  it('says nothing when the whole period was measured', () => {
    expect(lateStartNote(report(), 'en-US')).toBeNull();
    expect(lateStartLines([{ name: 'A', report: report() }], 'en-US')).toEqual([]);
  });

  it('says how much was measured, how far candles go back, and what the rules need', () => {
    expect(lateStartNote(late(), 'en-US')).toEqual({
      measured: 'Measured over 50 d of the 90 d requested.',
      candles: 'On this interval, candles only go back to Nov 9, 2026, 15:30.',
      warmup:
        'The rules need 22 candles before they can decide, so the measure starts after them. ' +
        'Buy and hold covers the same period.',
    });
  });

  // Un marché listé depuis peu : zéro trade n'y est pas un résultat.
  it('says nothing could be measured, rather than showing a period', () => {
    expect(lateStartNote(late({ from: null, to: null }), 'en-US')).toEqual({
      measured: 'Nothing could be measured over the period requested.',
      candles: 'On this interval, candles only go back to Nov 9, 2026, 15:30.',
      warmup: 'The rules need 22 candles before they can decide, and there are not enough yet.',
    });
  });

  it('names no date when there is no candle at all', () => {
    const empty = { requestedFrom: 0, firstCandle: null, warmupCandles: 22 };

    expect(lateStartNote(late({ from: null, to: null, lateStart: empty }), 'en-US')?.candles).toBe(
      'No candle could be read on this interval.',
    );
  });

  it('needs no name for a single strategy', () => {
    expect(lateStartLines([{ name: 'EMA', report: late() }], 'en-US')).toEqual([
      'Measured over 50 d of the 90 d requested.',
      'On this interval, candles only go back to Nov 9, 2026, 15:30.',
    ]);
  });

  // Chaque stratégie a son amorçage : seule la série leur est commune.
  it('names each strategy when several are shown, and the candles once', () => {
    const slow = late({ from: END - 30 * DAY });

    expect(
      lateStartLines(
        [
          { name: 'EMA', report: late() },
          { name: 'Slow', report: slow },
          { name: 'Whole', report: report() },
        ],
        'en-US',
      ),
    ).toEqual([
      'EMA: measured over 50 d of the 90 d requested.',
      'Slow: measured over 30 d of the 90 d requested.',
      'On this interval, candles only go back to Nov 9, 2026, 15:30.',
    ]);
  });
});

describe('measuredPeriod', () => {
  const at = (iso: string) => new Date(iso).getTime();

  it('gives the dates without their year when they share it', () => {
    expect(
      measuredPeriod(report({ from: at('2026-11-09T21:00'), to: at('2026-12-31T17:15') }), 'en-US'),
    ).toBe('Nov 9, 21:00 → Dec 31, 17:15');
  });

  // Sur un an, « Dec 31 → Dec 31 » ne disait pas laquelle était laquelle.
  it('gives the year when the period spans two', () => {
    expect(
      measuredPeriod(report({ from: at('2025-12-31T00:00'), to: at('2026-12-31T00:00') }), 'en-US'),
    ).toBe('Dec 31, 2025, 00:00 → Dec 31, 2026, 00:00');
  });

  it('is absent when nothing was measured', () => {
    expect(measuredPeriod(report({ from: null, to: null }), 'en-US')).toBeNull();
  });
});

/**
 * L'achat-conservation est valorisé à la dernière bougie : la stratégie doit l'être aussi, position ouverte
 * comprise. Mesuré le 2026-12-31 sur `BTC` 1W/1D : la ligne comparait 0,00 %, aucun trade n'étant fermé, à un
 * cours qui avait monté, quand la position ouverte perdait 2,50 %.
 */
describe('holdGap', () => {
  const HOLD = {
    maxDrawdown: { depthPercent: 0, peakTime: null, troughTime: null },
    maxDrawdownIntrabar: { depthPercent: 0, peakTime: null, troughTime: null },
    currentDrawdown: { depthPercent: 0, peakTime: null },
  };

  it('counts the position still open, valued at the last candle like buy and hold', () => {
    const open = report({
      total: stats({ realizedNetPercent: 0, unrealizedNetPercent: -2.5 }),
      hold: { ...HOLD, returnPercent: 0.09 },
    });

    expect(holdGap(open)).toBeCloseTo(-2.59, 10);
  });

  it('is the closed trades alone when nothing is open', () => {
    const closed = report({
      total: stats({ realizedNetPercent: 7 }),
      hold: { ...HOLD, returnPercent: -12.5 },
    });

    expect(holdGap(closed)).toBeCloseTo(19.5, 10);
  });

  // Une fenêtre vide n'a pas de référence : un écart y vaudrait le rendement, et se lirait comme un succès.
  it('is absent without a reference to compare to', () => {
    expect(holdGap(report({ hold: null }))).toBeNull();
  });
});

/** Un rendement ne se lit pas sans savoir sur quoi : 43 bougies ou 4 978 ne se croient pas pareil. */
describe('measuredSpan', () => {
  const at = (iso: string) => new Date(iso).getTime();
  const points = (count: number) =>
    Array.from({ length: count }, (_, i) => ({ time: i, long: 0, short: 0, total: 0, hold: 0 }));

  it('gives the interval, the dates and the number of candles', () => {
    const measured = report({
      from: at('2026-11-09T22:30'),
      to: at('2026-12-31T18:45'),
      equity: points(4978),
    });

    expect(measuredSpan(measured, '15', 'en-US')).toEqual([
      '15m',
      'Nov 9, 22:30 → Dec 31, 18:45',
      '4,978 candles',
    ]);
  });

  // Le code envoyé au bot (`240`) n'est pas le nom que le sélecteur affiche.
  it('names the interval as the chart does', () => {
    expect(measuredSpan(report(), '240', 'en-US')[0]).toBe('4H');
  });

  it('counts a single candle as one', () => {
    expect(measuredSpan(report({ equity: points(1) }), '60', 'en-US')[2]).toBe('1 candle');
  });

  it('says nothing was measured rather than showing a date', () => {
    const empty = report({ from: null, to: null, equity: [] });

    expect(measuredSpan(empty, '15', 'en-US')).toEqual(['15m', 'nothing measured']);
  });
});

describe('backtestLimits', () => {
  const BASE: BacktestFees = { maker: 0.00015, taker: 0.00045 };
  const joined = (fees: readonly BacktestFees[]) => backtestLimits(fees).join(' ').toLowerCase();

  it('never claims the figures ignore fees when a fee was charged', () => {
    /**
     * Le rapport est net de frais depuis les types partagés 0.27.0, et l'écran
     * l'annonce par une puce « net of fees ». Une note qui dit le contraire,
     * dans le même bloc, est pire qu'une note absente : elle fait lire un brut
     * là où un net est affiché. Constaté dans le navigateur le 2026-10-11.
     */
    expect(joined([BASE])).not.toMatch(/no fees|without fees|fees are not/);
  });

  // Le rapport facture par rôle depuis 0.38.0 : nommer un seul taux ferait lire
  // un latent servi en maker comme payé au taker, ou l'inverse.
  it('names the maker and the taker rate the report applied', () => {
    expect(joined([BASE])).toContain('net of 0.015% maker / 0.045% taker per side');
  });

  it('writes the rates without the tail of a floating-point product', () => {
    /**
     * ⚠️ Le palier de base **tombe juste** : `0.00045 * 100` vaut exactement
     * `0.045`. Éprouver l'arrondi sur lui ne prouve donc rien — la mutation qui
     * retire l'arrondi y survit. Les paliers de volume, eux, ne tombent pas
     * juste : `0.00035 * 100` rend `0.034999999999999996`.
     */
    expect(joined([{ maker: 0.0007, taker: 0.00035 }])).toContain(
      '0.07% maker / 0.035% taker per side',
    );
  });

  it('says a zero schedule is no fee, instead of announcing a net of zero', () => {
    /**
     * Un barème nul est un barème choisi — celui qui isole ce que les frais
     * coûtent. Annoncer « net of 0% » ferait lire un net là où il y a un brut.
     */
    const text = joined([{ maker: 0, taker: 0 }]);

    expect(text).toContain('no fees charged');
    expect(text).not.toContain('net of 0%');
  });

  it('refuses to name one schedule when the strategies on screen carry two', () => {
    /**
     * La note est rendue **une fois** pour toutes les stratégies visibles. En
     * nommer une seule serait faux pour l'autre — et une note fausse est pire
     * qu'une note vague.
     */
    const text = joined([BASE, { maker: 0.00003, taker: 0.00009 }]);

    expect(text).toContain('different rates per strategy');
    expect(text).toContain('0.003% maker / 0.009% taker');
    expect(text).toContain('0.015% maker / 0.045% taker');
  });

  it('names a schedule once when every strategy carries the same one', () => {
    // Deux rapports au même barème ne sont pas une divergence.
    expect(joined([BASE, { ...BASE }])).toContain('net of 0.015% maker / 0.045% taker per side');
    expect(joined([BASE, { ...BASE }])).not.toContain('different rates');
  });

  it('stays vague rather than invent a rate it cannot read', () => {
    /**
     * `buildBacktestReport` refuse un taux non fini ou négatif, donc un rapport
     * ne devrait jamais en porter. L'écran ne doit pas pour autant afficher
     * `NaN%` ni `-1%` : il retombe sur la formulation sans chiffre.
     */
    const unreadable: BacktestFees[][] = [
      [],
      [{ maker: Number.NaN, taker: 0.00045 }],
      [{ maker: 0.00015, taker: -1 }],
      [{ maker: 0.00015, taker: Number.POSITIVE_INFINITY }],
    ];
    for (const fees of unreadable) {
      expect(joined(fees)).toContain('net of the trading fees the server applies');
    }
  });

  it('still names what is not counted', () => {
    // Le funding et le slippage restent hors de portée : les taire les ferait
    // oublier, et le chiffre serait lu comme un résultat complet.
    for (const fees of [[BASE], [{ maker: 0, taker: 0 }], []]) {
      expect(joined(fees)).toContain('funding');
      expect(joined(fees)).toContain('slippage');
    }
  });

  /**
   * La note disait que take-profit, stop-loss, latents et comportement de sortie
   * n'étaient pas simulés. Ils le sont depuis les types partagés 0.38.0 : laissée,
   * la phrase ferait lire un chiffre protégé comme un chiffre nu.
   */
  it('no longer says protections, latents and the exit behaviour are left out', () => {
    expect(joined([BASE])).not.toContain('not simulated yet');
  });

  it('says how each kind of order fills, and which role it pays', () => {
    const text = joined([BASE]);

    expect(text).toContain("signals fill at their candle's close");
    expect(text).toContain('stops and targets at their trigger');
    expect(text).toContain('or at the open when it gapped past');
    expect(text).toContain('only once the price trades through it');
  });

  // L'OHLC ne dit pas l'ordre des prix dans une bougie : la convention qui le
  // tranche se dit, sinon un stop pris avant une cible se lirait comme un fait.
  it('names the convention that orders the prices within a candle', () => {
    expect(joined([BASE])).toContain('the worst is assumed first');
    expect(joined([BASE])).toContain('a stop before a target');
  });

  it('keeps the limits that do not depend on the fees', () => {
    expect(backtestLimits([BASE])).toHaveLength(9);
    expect(joined([BASE])).toContain('simplified simulation');
    expect(joined([BASE])).toContain('added, not compounded');
    expect(joined([BASE])).toContain('30 s after');
    expect(joined([BASE])).toContain('once per candle');
  });

  it('says the bot fills later than the backtest, and which way it leans', () => {
    /**
     * Le backtest exécute au close de la bougie du signal, le bot 30 s après
     * la frontière. Mesuré le 2026-10-14 sur 162 signaux réels : +1,53 point
     * de base en moyenne **contre** le trade, IC 95 % [0,22 ; 3,00], t = 2,14.
     *
     * Les deux moitiés comptent. Taire l'écart ferait lire le chiffre comme un
     * prix que le bot peut obtenir ; l'annoncer sans dire que son **signe
     * dépend de la stratégie** ferait croire à une taxe constante, alors que
     * la mesure ne porte que sur un croisement de moyennes, donc du momentum.
     */
    const line = backtestLimits([BASE]).find((l) => l.includes('30 s after'));

    expect(line).toBeDefined();
    expect(line).toMatch(/basis point/i);
    expect(line).toMatch(/depends on the strategy/i);
  });

  it('says the benchmark pays no fee, and what that is worth to it at the taker rate', () => {
    /**
     * Le hold est brut comme chez TradingView et Freqtrade, et l'écart avantage
     * la référence — donc désavantage la stratégie. Il entre et sort au marché :
     * l'aller-retour épargné se compte au taker, 0,09 % au palier de base.
     */
    expect(joined([BASE])).toContain('buy and hold pays no fee');
    expect(joined([BASE])).toContain('0.09%');
    // Deux barèmes à l'écran : on ne peut plus nommer un aller-retour unique.
    const two = joined([BASE, { maker: 0.00003, taker: 0.00009 }]);
    expect(two).toContain('pays no fee');
    expect(two).not.toContain('0.09%');
  });

  it('says the deeper drawdown is itself a floor, not the truth', () => {
    /**
     * La note annonçait un manque (« the real one is deeper ») tant que l'écran
     * n'avait que la mesure sur clôtures. Les deux sont là depuis les types
     * partagés 0.31.0, et la note doit donc apprendre à les lire — sans laisser
     * croire que la seconde est exacte : son sommet est lu sur la courbe
     * adverse, faute d'ordre connu à l'intérieur d'une bougie.
     */
    const text = joined([BASE]);

    expect(text).toContain('on candle closes');
    expect(text).toContain("at each candle's worst point");
    expect(text).toContain('lower bound');
  });
});

describe('drawdownWindow', () => {
  it('reports no window when the curve never fell below its peak', () => {
    // Pas de couple sommet/creux : il n'y a rien à dater, et inventer une borne
    // ferait lire une chute là où il n'y en a pas eu.
    expect(drawdownWindow({ depthPercent: 0, peakTime: null, troughTime: null }, H)).toBeNull();
  });

  it('dates the fall from the candle that reached the peak', () => {
    expect(drawdownWindow({ depthPercent: 12, peakTime: 2 * H, troughTime: 5 * H }, H)).toEqual({
      fromTime: 2 * H,
      toTime: 5 * H,
      durationMs: 3 * H,
      fromRangeStart: false,
    });
  });

  it('dates it from the range start when no candle reached the peak', () => {
    /**
     * Le cas courant, et non un bord : depuis les types partagés 0.30.0 le
     * sommet est planché au capital intact, donc une position ouverte sur la
     * première bougie met la courbe sous 1 avant qu'aucun point ne l'ait valu —
     * `peakTime` reste `null` et le sommet est le début de la fenêtre. Rendre ce
     * `null` à un `DatePipe` afficherait le 1er janvier 1970.
     */
    expect(drawdownWindow({ depthPercent: 8, peakTime: null, troughTime: 4 * H }, H)).toEqual({
      fromTime: H,
      toTime: 4 * H,
      durationMs: 3 * H,
      fromRangeStart: true,
    });
  });

  it('reports a zero duration rather than a fall that lasted nothing', () => {
    // Creux sur la première bougie, sommet au début de la fenêtre : la chute
    // s'est jouée **dans** cette bougie. L'écran a cette borne à dire, et une
    // durée de 0 est ce qui la lui fait dire plutôt que d'écrire « 0 min ».
    expect(drawdownWindow({ depthPercent: 0.045, peakTime: null, troughTime: H }, H)).toMatchObject(
      {
        durationMs: 0,
        fromRangeStart: true,
      },
    );
  });
});

describe('underwaterWindow', () => {
  it('dates the peak the curve is still under, and the time since', () => {
    // Le creux courant n'a pas de borne droite dans le rapport : son point de
    // mesure est la dernière bougie, et c'est elle qu'on lui donne.
    expect(underwaterWindow({ depthPercent: 6.88, peakTime: 2 * H }, H, 5 * H)).toEqual({
      fromTime: 2 * H,
      toTime: 5 * H,
      durationMs: 3 * H,
      fromRangeStart: false,
    });
  });

  it('says nothing when the curve is back at its peak', () => {
    expect(underwaterWindow({ depthPercent: 0, peakTime: 2 * H }, H, 5 * H)).toBeNull();
  });

  it('stays quiet on a fall too small to show, like its tone does', () => {
    /**
     * `percentTone` tient déjà cette règle : un recul de 0,004 % s'affiche
     * `0.00%`. Annoncer un compte « encore sous son sommet » à côté d'un zéro
     * ferait lire une alerte que le chiffre dément.
     */
    expect(underwaterWindow({ depthPercent: 0.004, peakTime: 2 * H }, H, 5 * H)).toBeNull();
  });

  it('falls back on the range start when no candle reached that peak', () => {
    // Même règle que pour le maximum : `peakTime` à `null` désigne le début de
    // la fenêtre, jamais une absence de sommet.
    expect(underwaterWindow({ depthPercent: 3, peakTime: null }, H, 4 * H)).toMatchObject({
      fromTime: H,
      fromRangeStart: true,
      durationMs: 3 * H,
    });
  });

  it('refuses to date anything on a window without a last candle', () => {
    // `BacktestReport.to` est nul quand la fenêtre n'a aucune bougie : il n'y a
    // alors pas d'instant présent à opposer au sommet.
    expect(underwaterWindow({ depthPercent: 3, peakTime: H }, H, null)).toBeNull();
    // Depuis les types partagés 0.62.0, une fenêtre vide n'a pas de début non plus.
    expect(underwaterWindow({ depthPercent: 3, peakTime: null }, null, null)).toBeNull();
  });
});

describe('formatDuration', () => {
  it('writes at most two units', () => {
    expect(formatDuration(2 * 24 * H + 12 * H + 30 * 60_000)).toBe('2 d 12 h');
    expect(formatDuration(4 * H + 30 * 60_000)).toBe('4 h 30 min');
    expect(formatDuration(45 * 60_000)).toBe('45 min');
  });

  it('drops a unit worth zero instead of writing it', () => {
    expect(formatDuration(3 * 24 * H)).toBe('3 d');
    expect(formatDuration(5 * H)).toBe('5 h');
  });

  it('never rounds a span down to no time at all', () => {
    // Aucune bougie ne dure moins d'une minute : une telle durée vient d'un
    // intervalle qu'Hyperliquid ne sert pas, et « 0 min » le nierait.
    expect(formatDuration(30_000)).toBe('< 1 min');
    expect(formatDuration(0)).toBe('< 1 min');
  });

  it('leaves a visible hole rather than inventing a duration', () => {
    // Une durée négative ou non finie ne peut venir que d'un rapport
    // incohérent ; « -2 d » se lirait comme une mesure.
    for (const impossible of [-1, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(formatDuration(impossible)).toBe('?');
    }
  });
});

describe('formatPercent', () => {
  it('always writes the sign of a non-zero value', () => {
    expect(formatPercent(1.234)).toBe('+1.23%');
    expect(formatPercent(-0.4)).toBe('-0.40%');
  });

  // Un −0,001 arrondi à « -0.00% » se lirait comme une perte.
  it('never shows a signed zero', () => {
    expect(formatPercent(-0.001)).toBe('0.00%');
    expect(formatPercent(0)).toBe('0.00%');
  });
});

describe('percentTone', () => {
  it('colours a gain up and a loss down', () => {
    expect(percentTone(1.2)).toBe('up');
    expect(percentTone(-0.4)).toBe('down');
  });

  // Vu sur un rapport réel : +0,005 % affiché « 0.00% » mais coloré en vert.
  it('judges the value as displayed, so a rounded zero stays neutral', () => {
    expect(percentTone(0.004)).toBeNull();
    expect(percentTone(-0.004)).toBeNull();
    expect(percentTone(0)).toBeNull();
  });
});

describe('formatPriceForDisplay', () => {
  it('keeps a readable precision at any price scale', () => {
    expect(formatPriceForDisplay(76438.5)).toBe('76,438.5');
    expect(formatPriceForDisplay(0.0000123456)).toBe('0.0000123456');
  });
});

describe('blockSides', () => {
  const TREE: LogicalGroup = { type: 'logical', operator: 'AND', conditions: [] };
  const LATENT = {
    orderType: 'limit' as const,
    anchor: { source: 'MARKET' as const },
    distance: { unit: 'ATR' as const, value: 1 },
    sizePercent: 100,
  };

  it('lists the sides whose signals are enabled', () => {
    expect(blockSides({ long: { signals: { enabled: true, entry: TREE } } })).toEqual(['LONG']);
    expect(blockSides(undefined)).toEqual([]);
  });

  // Un côté coupé ne décide pas : afficher ses colonnes ferait lire « 0 trade »
  // comme un résultat.
  it('leaves out a side whose signals are switched off', () => {
    expect(
      blockSides({
        long: { signals: { enabled: true, entry: TREE } },
        short: { signals: { enabled: false, entry: TREE } },
      }),
    ).toEqual(['LONG']);
  });

  // Un latent ouvre une position sans signal : son côté tient des trades.
  it('counts a side that can enter by an active latent alone', () => {
    expect(blockSides({ short: { latent: [LATENT] } })).toEqual(['SHORT']);
    expect(blockSides({ short: { latent: [{ ...LATENT, enabled: false }] } })).toEqual([]);
  });

  it('leaves out a side that only protects', () => {
    expect(
      blockSides({
        long: {
          protective: [
            {
              tpsl: 'sl',
              anchor: { source: 'ENTRY' },
              distance: { unit: 'ATR', value: 1 },
              sizePercent: 100,
            },
          ],
        },
      }),
    ).toEqual([]);
  });
});

describe('blockOrderKinds', () => {
  const TREE: LogicalGroup = { type: 'logical', operator: 'AND', conditions: [] };
  const LATENT = {
    orderType: 'limit' as const,
    anchor: { source: 'MARKET' as const },
    distance: { unit: 'ATR' as const, value: 1 },
    sizePercent: 100,
  };
  const STOP = {
    tpsl: 'sl' as const,
    anchor: { source: 'ENTRY' as const },
    distance: { unit: 'ATR' as const, value: 1 },
    sizePercent: 100,
  };

  const none = { limitEntries: false, stopLosses: false, takeProfits: false };

  it('finds no order in a block that only decides by signals', () => {
    expect(blockOrderKinds({ long: { signals: { enabled: true, entry: TREE } } })).toEqual(none);
    expect(blockOrderKinds(undefined)).toEqual(none);
  });

  /**
   * Par sorte : une paire à stop et à cible sans latent affichait `Limit entries 0 0 0` quand la
   * question était « pose-t-il des ordres » (mesuré le 2026-11-26).
   */
  it('tells each kind of order apart, on either side', () => {
    expect(blockOrderKinds({ short: { latent: [LATENT] } })).toEqual({
      ...none,
      limitEntries: true,
    });
    expect(
      blockOrderKinds({
        long: { protective: [STOP] },
        short: { protective: [{ ...STOP, tpsl: 'tp' }] },
      }),
    ).toEqual({ ...none, stopLosses: true, takeProfits: true });
  });

  // Une protection éteinte ne se pose pas : ses zéros dans le tableau ne diraient rien.
  it('ignores what is switched off', () => {
    expect(
      blockOrderKinds({
        long: {
          latent: [{ ...LATENT, enabled: false }],
          protective: [{ ...STOP, enabled: false }],
        },
      }),
    ).toEqual(none);
  });
});

describe('positionHow', () => {
  const SIGNAL: BacktestEntryCause = { kind: 'signal', branches: null };
  const latent = (index: number): BacktestEntryCause => ({ kind: 'latent', index });
  const branches = (...indices: number[]): BacktestEntryCause => ({
    kind: 'signal',
    branches: indices,
  });

  /** Une sortie à l'heure `H` ; sur signal, décidée à la même bougie sauf mention contraire. */
  const leg = (
    reason: BacktestExitLeg['reason'],
    fraction = 1,
    decidedByConvention = false,
    cause: BacktestExitCause = reason === 'signal'
      ? { kind: 'exit-rule', decidedAt: H }
      : { kind: 'protection', index: 0 },
  ): BacktestExitLeg => ({
    time: H,
    price: 1,
    fraction,
    reason,
    cause,
    role: 'taker',
    decidedByConvention,
  });

  // La liste ne montrait que des dates et des prix : un trade refermé par son
  // stop et un autre par son signal s'y lisaient pareil.
  it('says how a position entered and how it left, numbering orders as the bot logs do', () => {
    expect(positionHow({ entryCause: SIGNAL, size: 1, exits: [leg('stop-loss')] })).toBe(
      'Signal entry · stop-loss #1',
    );
    expect(positionHow({ entryCause: latent(1), size: 1, exits: [leg('signal')] })).toBe(
      'Limit entry #2 · exit rule',
    );
    expect(
      positionHow({
        entryCause: SIGNAL,
        size: 1,
        exits: [leg('take-profit', 1, false, { kind: 'protection', index: 2 })],
      }),
    ).toBe('Signal entry · take-profit #3');
  });

  /**
   * Le cas courant ne se dit pas : à 360 px, « Signal entry · signal exit » prenait deux lignes
   * sur **chaque** trade d'une stratégie à signaux seuls (mesuré le 2026-11-26).
   */
  it('says nothing of a position entered and left on its own signals, whole', () => {
    expect(positionHow({ entryCause: SIGNAL, size: 1, exits: [leg('signal')] })).toBeNull();
    expect(
      positionHow({
        entryCause: SIGNAL,
        size: 1,
        exits: [
          leg('signal', 1, false, { kind: 'entry-no-longer-true', decidedAt: H, ceased: [] }),
        ],
      }),
    ).toBeNull();
    expect(positionHow({ entryCause: SIGNAL, size: 1, exits: [] })).toBeNull();
  });

  // Étape 3a : avec un OR de tête, la branche distingue les trades d'une même stratégie.
  it('names the branch of a top OR that entered, counted from 1', () => {
    expect(positionHow({ entryCause: branches(1), size: 1, exits: [leg('signal')] })).toBe(
      'Branch 2 · exit rule',
    );
    expect(positionHow({ entryCause: branches(0, 2), size: 1, exits: [] })).toBe('Branches 1 + 3');
  });

  // Étape 3c : une branche nommée se dit par son nom, une branche sans nom garde son numéro.
  it('names a branch by its name when it has one, and by its number otherwise', () => {
    const names = ['Breakout', null, 'Pullback'];
    expect(positionHow({ entryCause: branches(0), size: 1, exits: [leg('signal')] }, names)).toBe(
      'Breakout · exit rule',
    );
    expect(positionHow({ entryCause: branches(0, 1), size: 1, exits: [] }, names)).toBe(
      'Breakout + Branch 2',
    );
    expect(positionHow({ entryCause: branches(0, 2), size: 0.5, exits: [] }, names)).toBe(
      'Breakout + Pullback, 50% size',
    );
    // Aucune des branches vraies n'a de nom : la forme d'avant, mot compris.
    expect(positionHow({ entryCause: branches(1), size: 1, exits: [] }, names)).toBe('Branch 2');
    expect(positionHow({ entryCause: branches(1, 3), size: 1, exits: [] }, names)).toBe(
      'Branches 2 + 4',
    );
    // Un latent n'est pas une branche.
    expect(positionHow({ entryCause: latent(0), size: 1, exits: [] }, names)).toBe(
      'Limit entry #1',
    );
  });

  it('says so instead of naming no branch, when a top OR entered with none true', () => {
    expect(positionHow({ entryCause: branches(), size: 1, exits: [] })).toBe(
      'Signal entry, no branch true',
    );
  });

  it('names a reversal, which a signal exit hid', () => {
    expect(
      positionHow({
        entryCause: SIGNAL,
        size: 1,
        exits: [leg('signal', 1, false, { kind: 'reversal', decidedAt: H })],
      }),
    ).toBe('Signal entry · reversal');
  });

  // `exitBehavior` a retenu une sortie décidée plus tôt : `decidedAt` est la bougie de la décision.
  it('says an exit was held when it was decided before the candle that carried it out', () => {
    expect(
      positionHow({
        entryCause: SIGNAL,
        size: 1,
        exits: [
          leg('signal', 1, false, {
            kind: 'entry-no-longer-true',
            decidedAt: 0,
            ceased: ['rules.long.entry.conditions[0]'],
          }),
        ],
      }),
    ).toBe('Signal entry · entry ended, held');
  });

  it('still speaks for a signal trade that was only partly sized', () => {
    expect(positionHow({ entryCause: SIGNAL, size: 0.5, exits: [leg('signal')] })).toBe(
      'Signal entry, 50% size · exit rule',
    );
  });

  it('gives the share of each exit only when there are several', () => {
    expect(
      positionHow({
        entryCause: latent(0),
        size: 0.5,
        exits: [leg('take-profit', 0.5), leg('signal', 0.5)],
      }),
    ).toBe('Limit entry #1, 50% size · take-profit #1 50%, exit rule 50%');
  });

  it('says nothing of an exit a still-open position has not had', () => {
    expect(positionHow({ entryCause: latent(0), size: 1, exits: [] })).toBe('Limit entry #1');
  });

  it('says when the simulation decided by convention', () => {
    expect(
      positionHow({
        entryCause: SIGNAL,
        size: 1,
        exits: [leg('stop-loss')],
        decidedByConvention: true,
      }),
    ).toBe('Signal entry · stop-loss #1 · by convention');
    // Une position encore ouverte n'a que ses sorties pour le dire.
    expect(positionHow({ entryCause: SIGNAL, size: 1, exits: [leg('stop-loss', 0.5, true)] })).toBe(
      'Signal entry · stop-loss #1 · by convention',
    );
  });
});

describe('entryGroupTables', () => {
  const group = (
    side: 'LONG' | 'SHORT',
    entry: BacktestEntryCause,
    trades: number,
  ): BacktestEntryGroup => ({
    side,
    entry,
    trades,
    wins: trades,
    losses: 0,
    breakeven: 0,
    winRatePercent: 100,
    realizedNetPercent: 2.5,
  });
  const signal = (...branches: number[]): BacktestEntryCause => ({ kind: 'signal', branches });

  it('labels each group as the trade lines do, in the order of the report', () => {
    const tables = entryGroupTables([
      group('LONG', signal(0), 40),
      group('LONG', signal(0, 2), 40),
      group('LONG', { kind: 'latent', index: 0 }, 40),
    ]);

    expect(tables).toEqual([
      {
        side: 'LONG',
        rows: [
          {
            label: 'Branch 1',
            trades: 40,
            winRatePercent: 100,
            realizedNetPercent: 2.5,
            thin: false,
          },
          {
            label: 'Branches 1 + 3',
            trades: 40,
            winRatePercent: 100,
            realizedNetPercent: 2.5,
            thin: false,
          },
          {
            label: 'Limit entry #1',
            trades: 40,
            winRatePercent: 100,
            realizedNetPercent: 2.5,
            thin: false,
          },
        ],
      },
    ]);
  });

  it('labels a group by the names of its side, never by those of the other side', () => {
    const tables = entryGroupTables(
      [
        group('LONG', signal(0), 40),
        group('LONG', signal(0, 1), 40),
        group('SHORT', signal(0), 40),
        group('SHORT', signal(1), 40),
      ],
      { LONG: ['Breakout', null], SHORT: [null, 'Fade'] },
    );

    expect(tables.map((table) => [table.side, table.rows.map((row) => row.label)])).toEqual([
      ['LONG', ['Breakout', 'Breakout + Branch 2']],
      ['SHORT', ['Branch 1', 'Fade']],
    ]);
  });

  // Un seul groupe referait la colonne de son côté, au chiffre près.
  it('gives a side its table only when it has two groups or more', () => {
    const tables = entryGroupTables([
      group('LONG', { kind: 'signal', branches: null }, 12),
      group('SHORT', signal(0), 5),
      group('SHORT', signal(1), 5),
    ]);

    expect(tables.map((table) => table.side)).toEqual(['SHORT']);
  });

  it('is empty for a rule without a top OR and without a limit entry, the usual case', () => {
    expect(entryGroupTables([group('LONG', { kind: 'signal', branches: null }, 50)])).toEqual([]);
    expect(entryGroupTables([])).toEqual([]);
  });

  it(`greys out a group under ${ENTRY_GROUP_MIN_TRADES} trades, and not one at it`, () => {
    const [table] = entryGroupTables([
      group('LONG', signal(0), ENTRY_GROUP_MIN_TRADES - 1),
      group('LONG', signal(1), ENTRY_GROUP_MIN_TRADES),
    ]);

    expect(table!.rows.map((row) => row.thin)).toEqual([true, false]);
  });
});

describe('simulationNotes', () => {
  it('says nothing when the simulation decided nothing alone and held nothing back', () => {
    expect(simulationNotes(report())).toEqual([]);
  });

  it('counts the trades decided by convention, and says their result depends on it', () => {
    const [note] = simulationNotes(report({ total: stats({ decidedByConvention: 3 }) }));

    expect(note).toContain('3 trades were decided by convention');
    expect(note).toContain('depends on that assumption');
  });

  it('counts the positions the exit behaviour held past their exit signal', () => {
    const [note] = simulationNotes(report({ simulation: { blockedExits: 1 } }));

    expect(note).toContain('1 position was held past an exit signal');
  });
});

describe('equityLines', () => {
  it('always draws the benchmark, whatever the strategy did', () => {
    /**
     * « Ne rien faire » est la référence à battre. Une courbe qui monte seule à
     * l'écran se lit comme un succès, même quand le cours qu'elle suit a fait
     * mieux — c'est pour ça que celle-ci n'est jamais optionnelle.
     *
     * Elle vient du rapport (`equity[].hold`, types partagés 0.33.0) : l'app ne
     * la calcule pas, elle la lit, comme tout le reste de cet écran.
     */
    const lines = equityLines(
      report({
        equity: [
          { time: H, long: 1, short: 2, total: 3, hold: 5 },
          { time: 2 * H, long: 4, short: 5, total: 9, hold: 12 },
        ],
      }),
      ['LONG'],
    );

    expect(lines.at(-1)?.id).toBe('hold');
    expect(lines.at(-1)?.points.map((p) => p.value)).toEqual([5, 12]);
  });

  it('draws the total alone when only one side traded', () => {
    const lines = equityLines(report({ long: stats({ trades: 2 }) }), ['LONG', 'SHORT']);

    expect(lines.map((l) => l.id)).toEqual(['total', 'hold']);
    expect(lines[0]?.points.map((p) => p.value)).toEqual([3, 9]);
  });

  it('adds each side under the total when both sides traded', () => {
    const lines = equityLines(report({ long: stats({ trades: 1 }), short: stats({ trades: 1 }) }), [
      'LONG',
      'SHORT',
    ]);

    expect(lines.map((l) => l.id)).toEqual(['total', 'LONG', 'SHORT', 'hold']);
  });

  it('counts a side holding only an open position as active', () => {
    const lines = equityLines(
      report({
        long: stats({ trades: 1 }),
        openPositions: [
          {
            side: 'SHORT',
            entryTime: H,
            entryPrice: 1,
            entryKind: 'signal',
            entryCause: { kind: 'signal', branches: null },
            size: 1,
            exits: [],
            remaining: 1,
            markTime: 2 * H,
            markPrice: 1,
            unrealizedGrossPercent: 0,
            unrealizedNetPercent: 0,
          },
        ],
      }),
      ['LONG', 'SHORT'],
    );

    expect(lines.map((l) => l.id)).toEqual(['total', 'LONG', 'SHORT', 'hold']);
  });
});

describe('tradeFocusRange', () => {
  it('frames a short trade with at least ten candles on each side', () => {
    expect(tradeFocusRange({ entryTime: 100 * H, exitTime: 102 * H }, H, 500 * H)).toEqual({
      from: 90 * H,
      to: 112 * H,
    });
  });

  it('frames a long trade with half its duration on each side', () => {
    expect(tradeFocusRange({ entryTime: 100 * H, exitTime: 140 * H }, H, 500 * H)).toEqual({
      from: 80 * H,
      to: 160 * H,
    });
  });

  it('runs an open position to the last candle, never beyond', () => {
    expect(tradeFocusRange({ entryTime: 490 * H, exitTime: null }, H, 500 * H)).toEqual({
      from: 480 * H,
      to: 500 * H,
    });
  });
});

describe('entryBranchNames', () => {
  const close = (value: number): RuleNode => ({
    type: 'comparison',
    operator: 'GT',
    left: { type: 'price', field: 'close' },
    right: { type: 'number', value },
  });
  const group = (operator: 'AND' | 'OR', conditions: RuleNode[], label?: string): LogicalGroup => ({
    type: 'logical',
    operator,
    conditions,
    ...(label === undefined ? {} : { label }),
  });
  const strategy = (
    long: LogicalGroup | null,
    short: LogicalGroup | null = null,
    shortEnabled = true,
  ) =>
    ({
      ...(long ? { long: { signals: { enabled: true, entry: long } } } : {}),
      ...(short ? { short: { signals: { enabled: shortEnabled, entry: short } } } : {}),
    }) as unknown as IExchangeStrategy;

  it('reads the name of each branch of a top OR, null for a branch without one', () => {
    const entry = group('OR', [
      group('AND', [close(1)], 'Breakout'),
      close(2),
      group('AND', [close(3)]),
    ]);

    expect(entryBranchNames(strategy(entry))).toEqual({ LONG: ['Breakout', null, null] });
  });

  // Seules les branches d'un OR de tête font des causes ; une tête AND n'a qu'une branche, la règle.
  it('gives no names to a side whose entry rule is not a top OR, even with named groups inside', () => {
    const entry = group('AND', [group('OR', [close(1)], 'Breakout')], 'Whole rule');

    expect(entryBranchNames(strategy(entry))).toEqual({});
  });

  it('reads each side apart, and skips a side whose signals are off', () => {
    const long = group('OR', [group('AND', [close(1)], 'Breakout')]);
    const short = group('OR', [group('AND', [close(1)], 'Fade')]);

    expect(entryBranchNames(strategy(long, short))).toEqual({
      LONG: ['Breakout'],
      SHORT: ['Fade'],
    });
    expect(entryBranchNames(strategy(long, short, false))).toEqual({ LONG: ['Breakout'] });
    expect(entryBranchNames(null)).toEqual({});
  });
});
