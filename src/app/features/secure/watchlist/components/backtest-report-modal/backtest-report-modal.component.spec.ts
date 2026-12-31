import { Component, input } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { ModalController } from '@ionic/angular/standalone';
import type {
  BacktestEntryGroup,
  BacktestExitLeg,
  BacktestReport,
  BacktestStats,
  BacktestTrade,
  IExchangeStrategy,
} from '@syldel/trading-shared-types';
import { EquityCurveComponent } from '../equity-curve/equity-curve.component';
import { TradeExplanationModalComponent } from '../trade-explanation-modal/trade-explanation-modal.component';
import { BacktestReportModalComponent } from './backtest-report-modal.component';

/**
 * La modale n'a qu'un enchaînement à risque — toucher un trade doit recentrer
 * le chart sur **ce** trade — et des règles d'affichage qui, cassées, feraient
 * lire un chiffre que le bot n'a pas donné : les anomalies et les décisions par
 * convention jamais escamotées, le net jamais remplacé par le brut.
 *
 * La courbe est remplacée par un double : lightweight-charts dessine sur un
 * canvas que jsdom ne sait pas fournir, et ce n'est pas ce qui est testé ici.
 */
@Component({ selector: 'app-equity-curve', standalone: true, template: '' })
class EquityCurveStub {
  readonly lines = input<unknown>();
}

const H = 3_600_000;

const STRATEGY = {
  name: 'EMA cross',
  shortname: 'advanced-rules',
  exitBehavior: 'STRATEGY_SIGNAL',
} as IExchangeStrategy;
const REQUEST = { symbol: 'xyz:BRENTOIL', interval: '60' } as const;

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

/**
 * L'achat-conservation, plat par défaut : les tests qui ne le regardent pas ne
 * doivent pas le lire non plus.
 */
function holdFixture(): NonNullable<BacktestReport['hold']> {
  return {
    returnPercent: 0,
    maxDrawdown: { depthPercent: 0, peakTime: null, troughTime: null },
    maxDrawdownIntrabar: { depthPercent: 0, peakTime: null, troughTime: null },
    currentDrawdown: { depthPercent: 0, peakTime: null },
  };
}

const NONE = { limitEntries: false, stopLosses: false, takeProfits: false };

/**
 * Une sortie, par défaut sur la règle de sortie à la bougie qui l'a décidée — le cas courant, que la
 * liste ne commente pas ; une protection est la première de sa liste.
 */
function leg(
  time: number,
  price: number,
  reason: BacktestExitLeg['reason'] = 'signal',
): BacktestExitLeg {
  return {
    time,
    price,
    fraction: 1,
    reason,
    cause:
      reason === 'signal'
        ? { kind: 'exit-rule', decidedAt: time }
        : { kind: 'protection', index: 0 },
    role: 'taker',
    decidedByConvention: false,
  };
}

/** Un trade entré et sorti sur signal, en entier : la forme la plus courante. */
function trade(
  entryTime: number,
  exitTime: number,
  exitPrice: number,
  returns: { gross: number; net: number },
  overrides: Partial<BacktestTrade> = {},
): BacktestTrade {
  return {
    side: 'LONG',
    entryTime,
    entryPrice: 100,
    entryKind: 'signal',
    entryCause: { kind: 'signal', branches: null },
    entryRole: 'taker',
    size: 1,
    exits: [leg(exitTime, exitPrice)],
    exitTime,
    exitPrice,
    grossReturnPercent: returns.gross,
    netReturnPercent: returns.net,
    decidedByConvention: false,
    ...overrides,
  };
}

function report(overrides: Partial<BacktestReport> = {}): BacktestReport {
  return {
    from: H,
    to: 10 * H,
    lateStart: null,
    // Paliers de base, écrits en clair : un test ne gagne rien à relire la
    // constante du paquet, et il dirait alors la même chose qu'elle.
    fees: { maker: 0.00015, taker: 0.00045 },
    simulation: { blockedExits: 0 },
    long: stats({ trades: 2 }),
    short: stats(),
    total: stats({ trades: 2 }),
    hold: holdFixture(),
    exposurePercent: 0,
    trades: [
      trade(2 * H, 3 * H, 101, { gross: 1, net: 1 }),
      trade(5 * H, 7 * H, 98, { gross: -2, net: -2 }),
    ],
    byEntryCause: [],
    openPositions: [],
    carriedIn: [],
    equity: [{ time: H, long: 0, short: 0, total: 0, hold: 0 }],
    anomalies: [],
    ...overrides,
  };
}

const badgesIn = (host: HTMLElement) =>
  [...host.querySelectorAll('app-side-badge ion-badge')].map((badge) => badge.textContent?.trim());

describe('BacktestReportModalComponent', () => {
  let fixture: ComponentFixture<BacktestReportModalComponent>;
  let modalCtrl: {
    dismissed: { data: unknown; role?: string }[];
    create: (options: {
      component: unknown;
      componentProps: Record<string, () => unknown>;
    }) => Promise<unknown>;
  };

  function mount(
    value: BacktestReport,
    sides: ('LONG' | 'SHORT')[] = ['LONG', 'SHORT'],
    orders = NONE,
    strategy: IExchangeStrategy = STRATEGY,
  ): HTMLElement {
    fixture = TestBed.createComponent(BacktestReportModalComponent);
    fixture.componentRef.setInput('name', 'EMA cross');
    fixture.componentRef.setInput('color', '#4dd0e1');
    fixture.componentRef.setInput('report', value);
    fixture.componentRef.setInput('strategyId', 's1');
    fixture.componentRef.setInput('strategy', strategy);
    fixture.componentRef.setInput('request', REQUEST);
    fixture.componentRef.setInput('sides', sides);
    fixture.componentRef.setInput('orders', orders);
    fixture.detectChanges();
    return fixture.nativeElement as HTMLElement;
  }

  beforeEach(() => {
    TestBed.configureTestingModule({ imports: [BacktestReportModalComponent] });
    TestBed.overrideComponent(BacktestReportModalComponent, {
      remove: { imports: [EquityCurveComponent] },
      add: { imports: [EquityCurveStub] },
    });
    modalCtrl = TestBed.inject(ModalController) as unknown as typeof modalCtrl;
    modalCtrl.dismissed.length = 0;
  });

  /**
   * La période est celle que le rapport a **mesurée**. L'en-tête disait « Visible range » et répétait la
   * date demandée, même sans bougie pour la couvrir (mesuré le 2026-12-31 : 90 jours annoncés, 52 mesurés).
   */
  it('gives the measured period, with no warning when it is the one requested', () => {
    const host = mount(report());

    expect(host.querySelector('.window')?.textContent).toMatch(/^\s*Measured: .+ → .+/);
    expect(host.querySelector('app-notice')).toBeNull();
  });

  it('warns above the figures when the measure starts later than requested', () => {
    const host = mount(
      report({ lateStart: { requestedFrom: -80 * H, firstCandle: 0, warmupCandles: 22 } }),
    );

    const notice = host.querySelector('app-notice[data-tone="warning"]')!;
    expect(notice.textContent).toContain('Measured over 9 h of the 3 d 18 h requested.');
    expect(notice.textContent).toContain('The rules need 22 candles');
    expect(
      notice.compareDocumentPosition(host.querySelector('.stats')!) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  // Sans quoi un tableau de zéros se lirait « cette stratégie n'a pas tradé ».
  it('says nothing was measured on a market too young for the rules', () => {
    const host = mount(
      report({
        from: null,
        to: null,
        hold: null,
        trades: [],
        equity: [],
        lateStart: { requestedFrom: H, firstCandle: 5 * H, warmupCandles: 200 },
      }),
    );

    expect(host.querySelector('.window')?.textContent?.trim()).toBe('Measured: nothing');
    expect(host.querySelector('app-notice')?.textContent).toContain(
      'Nothing could be measured over the period requested.',
    );
  });

  // Newest first : le trade visé est le premier de la liste, celui de 5h.
  it('closes on the target of a trade and hands back exactly its range', () => {
    const host = mount(report());
    const create = vi.spyOn(modalCtrl, 'create');

    host.querySelectorAll<HTMLElement>('ion-item[button] .locate')[0]?.click();

    expect(modalCtrl.dismissed.at(-1)).toEqual({
      role: 'focus',
      data: { entryTime: 5 * H, exitTime: 7 * H },
    });
    // Le clic ne remonte pas à la ligne : il n'ouvre pas aussi l'explication.
    expect(create).not.toHaveBeenCalled();
  });

  // La position part telle que le rapport l'a rendue : le bot la compare au rejeu.
  it('opens the explanation of a tapped trade over the report, without closing it', async () => {
    const host = mount(report());
    const create = vi.spyOn(modalCtrl, 'create');

    host.querySelectorAll<HTMLElement>('ion-item[button]')[0]?.click();
    await fixture.whenStable();

    expect(create).toHaveBeenCalledTimes(1);
    const props = create.mock.calls[0]![0].componentProps;
    const shown = report().trades[1]!;
    expect(create.mock.calls[0]![0].component).toBe(TradeExplanationModalComponent);
    expect(props['strategyId']!()).toBe('s1');
    expect(props['strategy']!()).toBe(STRATEGY);
    expect(props['request']!()).toBe(REQUEST);
    expect(props['position']!()).toEqual({
      side: shown.side,
      entryTime: shown.entryTime,
      entryPrice: shown.entryPrice,
      entryCause: shown.entryCause,
      exits: shown.exits,
    });
    expect(modalCtrl.dismissed).toEqual([]);
  });

  /**
   * Le drawdown n'avait aucun test : toutes les fixtures le laissaient à 0, donc
   * rien ne vérifiait qu'il s'affiche, ni avec quel signe.
   *
   * Depuis la version 0.26.0 des types partagés, `depthPercent` est le drawdown
   * **relatif standard** — un pourcentage du sommet, et non plus un écart de
   * points cumulés sans dénominateur. Un chiffre qui veut enfin dire quelque
   * chose mérite d'être épinglé.
   */
  it('shows the max drawdown as a loss, with its sign', () => {
    const host = mount(
      report({
        long: stats({ maxDrawdown: { depthPercent: 25.24, peakTime: H, troughTime: 5 * H } }),
        short: stats(),
        total: stats({ maxDrawdown: { depthPercent: 25.24, peakTime: H, troughTime: 5 * H } }),
      }),
    );

    const row = [...host.querySelectorAll('tbody tr')].find((tr) =>
      tr.querySelector('th')?.textContent?.includes('Max drawdown'),
    );

    expect([...(row?.querySelectorAll('td') ?? [])].map((td) => td.textContent?.trim())).toEqual([
      '-25.24%',
      '0.00%',
      '-25.24%',
    ]);
  });

  it('leaves a drawdown too small to display uncoloured', () => {
    // La règle que `percentTone` porte : un 0,004 % s'affiche `0.00%`, et le
    // colorer en rouge annoncerait une perte que le texte ne montre pas.
    const host = mount(
      report({
        long: stats({ maxDrawdown: { depthPercent: 0.004, peakTime: H, troughTime: 2 * H } }),
        short: stats(),
        total: stats(),
      }),
    );

    const cell = [...host.querySelectorAll('tbody tr')]
      .find((tr) => tr.querySelector('th')?.textContent?.includes('Max drawdown'))
      ?.querySelector('td');

    expect(cell?.textContent?.trim()).toBe('0.00%');
    expect(cell?.classList.contains('down')).toBe(false);
  });

  /**
   * Les bornes de la baisse : la profondeur seule ne dit pas si 25 % se sont
   * joués en quatre heures ou en quatre mois, et c'est cette durée que
   * Freqtrade comme TradingView publient à côté du chiffre.
   */
  it('dates the deepest drawdown and says how long it lasted', () => {
    const host = mount(
      report({
        long: stats({ maxDrawdown: { depthPercent: 25.24, peakTime: 2 * H, troughTime: 9 * H } }),
        short: stats(),
        total: stats({ maxDrawdown: { depthPercent: 25.24, peakTime: 2 * H, troughTime: 9 * H } }),
      }),
    );

    const lines = [...host.querySelectorAll('.drawdowns li')].map((li) =>
      li.textContent?.replace(/\s+/g, ' ').trim(),
    );

    expect(lines[0]).toContain('-25.24%');
    expect(lines[0]).toContain('7 h');
    // Le côté qui n'a jamais baissé ne reçoit pas une borne inventée.
    expect(lines[1]).toContain('never fell below its peak');
  });

  /**
   * `peakTime: null` ne veut pas dire « pas de sommet » depuis les types
   * partagés 0.30.0 : le sommet est le **début de la fenêtre**, que la courbe
   * n'a jamais regagné. Rendu tel quel à un `DatePipe`, ce `null` afficherait
   * « Jan 1, 01:00 » — une date de 1970 présentée comme un sommet de marché.
   */
  it('says the peak is the range start rather than dating it in 1970', () => {
    const host = mount(
      report({
        long: stats({ maxDrawdown: { depthPercent: 8, peakTime: null, troughTime: 4 * H } }),
        short: stats(),
        total: stats(),
      }),
    );

    const line = host.querySelector('.drawdowns li')?.textContent?.replace(/\s+/g, ' ').trim();

    // La borne gauche est mesurée **avant** la flèche : une date rendue là y
    // apparaîtrait, et les dates de ce fixture tombent justement en 1970.
    expect(line).toMatch(/-8\.00% Range start → /);
  });

  /**
   * La référence à battre, à côté du rendement qu'elle juge. « Ne rien faire »
   * est ce qu'une stratégie doit dépasser pour exister, et un rendement positif
   * affiché seul se lit comme un succès.
   */
  it('puts the benchmark one line under the return it judges', () => {
    const host = mount(
      report({
        total: stats({ realizedNetPercent: -3.28 }),
        hold: {
          returnPercent: 12.5,
          maxDrawdown: { depthPercent: 18.4, peakTime: 2 * H, troughTime: 6 * H },
          maxDrawdownIntrabar: { depthPercent: 20.1, peakTime: 2 * H, troughTime: 6 * H },
          currentDrawdown: { depthPercent: 0, peakTime: 10 * H },
        },
        exposurePercent: 23.4,
      }),
    );

    const rows = [...host.querySelectorAll('tbody tr')].map((tr) => [
      tr.querySelector('th')?.textContent?.trim(),
      tr.querySelector('td')?.textContent?.trim(),
    ]);
    const labels = rows.map((row) => row[0]);

    expect(labels.indexOf('Buy and hold')).toBe(labels.indexOf('Realized, net of fees') + 1);
    expect(rows.find((row) => row[0] === 'Buy and hold')?.[1]).toBe('+12.50%');
    expect(rows.find((row) => row[0] === 'Time in position')?.[1]).toBe('23%');
  });

  it('spreads the benchmark across the sides, having none of its own', () => {
    // Une valeur par colonne ferait croire à un hold par côté ; et une colonne
    // de plus ne tiendrait pas à 360 px.
    const host = mount(report({ hold: { ...holdFixture(), returnPercent: 1 } }));

    const cell = [...host.querySelectorAll('tbody tr')]
      .find((tr) => tr.querySelector('th')?.textContent?.includes('Buy and hold'))
      ?.querySelector('td');

    expect(cell?.getAttribute('colspan')).toBe('3');
  });

  it('gives the benchmark the same drawdown lines as the sides', () => {
    const host = mount(
      report({
        hold: {
          ...holdFixture(),
          maxDrawdown: { depthPercent: 18.4, peakTime: 2 * H, troughTime: 6 * H },
          currentDrawdown: { depthPercent: 5.2, peakTime: 8 * H },
        },
      }),
    );

    const blocks = [...host.querySelectorAll('.drawdowns')].map((ul) =>
      ul.textContent?.replace(/\s+/g, ' ').trim(),
    );

    expect(blocks[0]).toContain('Buy and hold');
    expect(blocks[0]).toContain('-18.40%');
    expect(blocks[1]).toContain('Buy and hold');
  });

  it('reads the payoff ratio, and refuses one it cannot compute', () => {
    const host = mount(
      report({
        long: stats({ payoffRatio: 2.37 }),
        short: stats({ payoffRatio: null }),
        total: stats(),
      }),
    );

    const cells = [...host.querySelectorAll('tbody tr')]
      .find((tr) => tr.querySelector('th')?.textContent?.includes('Payoff ratio'))
      ?.querySelectorAll('td');

    expect([...(cells ?? [])].map((td) => td.textContent?.trim())).toEqual(['2.37', '—', '—']);
  });

  /**
   * Les trois lectures d'un même creux, que le rapport porte depuis les types
   * partagés 0.31.0. Les afficher ensemble est tout l'intérêt : l'intra-bougie
   * ne peut pas être moins profond que les clôtures, et le courant distingue un
   * creux refermé d'un creux ouvert.
   */
  // Trois listes, trois gabarits : une pastille écrite à part dans l'une d'elles se lirait « Long »
  // quand Open Orders et Trade History disent « LONG ».
  it('writes the side of a position with the badge of the order lists, in its three lists', () => {
    const host = mount(
      report({
        trades: [trade(2 * H, 3 * H, 101, { gross: 1, net: 1 })],
        openPositions: [
          {
            side: 'SHORT',
            entryTime: 8 * H,
            entryPrice: 100,
            entryKind: 'signal',
            entryCause: { kind: 'signal', branches: null },
            size: 1,
            exits: [],
            remaining: 1,
            markTime: 10 * H,
            markPrice: 99,
            unrealizedGrossPercent: 1,
            unrealizedNetPercent: 1,
          },
        ],
        carriedIn: [
          { side: 'LONG', entryTime: H, entryPrice: 100, exitTime: 2 * H, exitPrice: 101 },
        ],
      }),
    );
    expect(badgesIn(host)).toEqual(['SHORT', 'LONG', 'LONG']);
  });

  it('puts the three drawdown readings side by side', () => {
    const host = mount(
      report({
        long: stats({
          maxDrawdown: { depthPercent: 6.88, peakTime: 2 * H, troughTime: 5 * H },
          maxDrawdownIntrabar: { depthPercent: 8.1, peakTime: 2 * H, troughTime: 5 * H },
          currentDrawdown: { depthPercent: 3.2, peakTime: 7 * H },
        }),
        short: stats(),
        total: stats(),
      }),
    );

    const rowFor = (label: string) =>
      [...host.querySelectorAll('tbody tr')]
        .find((tr) => tr.querySelector('th')?.textContent?.includes(label))
        ?.querySelector('td')
        ?.textContent?.trim();

    expect(rowFor('Max drawdown, net')).toBe('-6.88%');
    expect(rowFor('Max drawdown, intrabar')).toBe('-8.10%');
    expect(rowFor('Below its peak now')).toBe('-3.20%');
  });

  it('says since when a side is still under water, and for how long', () => {
    const host = mount(
      report({
        long: stats({ currentDrawdown: { depthPercent: 3.2, peakTime: 6 * H } }),
        short: stats(),
        total: stats(),
      }),
    );

    const lines = [...host.querySelectorAll('h2')]
      .find((h) => h.textContent?.includes('Still under water'))
      ?.nextElementSibling?.textContent?.replace(/\s+/g, ' ')
      .trim();

    // La fenêtre court jusqu'à la dernière bougie du rapport (10 h), soit 4 h.
    expect(lines).toContain('Long');
    expect(lines).toContain('since');
    expect(lines).toContain('4 h');
    // La profondeur reste au tableau : la répéter ferait chercher une différence.
    expect(lines).not.toContain('3.20%');
  });

  it('says the drawdowns are closed rather than leaving the section empty', () => {
    // Une section absente se lit comme une donnée manquante ; ici c'est une
    // bonne nouvelle, et elle doit s'écrire.
    const host = mount(report({ long: stats(), short: stats(), total: stats() }));

    const note = [...host.querySelectorAll('h2')]
      .find((h) => h.textContent?.includes('Still under water'))
      ?.nextElementSibling?.textContent?.trim();

    expect(note).toContain('back at its peak');
  });

  it('names the candle instead of a duration when the fall fits inside one', () => {
    /**
     * Creux sur la première bougie, sommet au début de la fenêtre : la durée
     * vaut 0, et « over 0 min » nierait la bougie dans laquelle la chute s'est
     * jouée. Le cas se produit dès qu'une position est ouverte sur la première
     * bougie de la fenêtre — son frais d'entrée met la courbe sous le capital
     * intact.
     */
    const host = mount(
      report({
        long: stats({ maxDrawdown: { depthPercent: 0.045, peakTime: null, troughTime: H } }),
        short: stats(),
        total: stats(),
      }),
    );

    const line = host.querySelector('.drawdowns li')?.textContent?.replace(/\s+/g, ' ').trim();

    expect(line).toContain('within one candle');
    expect(line).not.toContain('min');
  });

  /**
   * Le brut et le net rendus **distincts**, parce que toutes les fixtures les
   * laissaient egaux a zero : rien ne verifiait donc lequel la vue affiche.
   * C'est le meme trou que celui trouve sur le drawdown le 2026-10-08.
   */
  it('shows the net figure where it matters, and the gross beside it', () => {
    const host = mount(
      report({
        long: stats({
          trades: 1,
          realizedGrossPercent: 10,
          realizedNetPercent: 9.8,
          unrealizedGrossPercent: 4,
          unrealizedNetPercent: 3.9,
        }),
        short: stats(),
        total: stats(),
      }),
    );

    const row = (label: string) =>
      [...host.querySelectorAll('tbody tr')]
        .find((tr) => tr.querySelector('th')?.textContent?.trim() === label)
        ?.querySelector('td')
        ?.textContent?.trim();

    expect(row('Realized, gross')).toBe('+10.00%');
    expect(row('Realized, net of fees')).toBe('+9.80%');
    expect(row('Open, net of fees')).toBe('+3.90%');
  });

  it('shows a trade return net of fees, never gross', () => {
    // Un trade a +1 brut et -0,2 net est une **perte** : l'afficher en vert a
    // +1 dirait l'inverse de ce que le compte a fait.
    const host = mount(report({ trades: [trade(2 * H, 3 * H, 101, { gross: 1, net: -0.2 })] }));

    expect(host.textContent).toContain('-0.20%');
    expect(host.textContent).not.toContain('+1.00%');
  });

  it('says the curve figures are net of fees', () => {
    // Sans ca, l'ecran affiche un pourcentage dont rien ne dit de quoi il est
    // net - le defaut que ce changement corrige.
    const host = mount(report());

    expect(host.textContent).toContain('net of the trading fees');
  });

  // Une position à la fois, comme le bot : le total existe toujours depuis les types partagés 0.38.0.
  it('always shows a total column', () => {
    const host = mount(report());

    expect([...host.querySelectorAll('thead th')].map((th) => th.textContent?.trim())).toEqual([
      '',
      'Long',
      'Short',
      'Total',
    ]);
  });

  it('lists every anomaly the simulation reported', () => {
    const message =
      'The LONG position opened at 7200000 could not get its protections at 10800000: the ATR of the entry is unknown.';
    const host = mount(
      report({
        anomalies: [{ code: 'PROTECTION_UNAVAILABLE', time: 3 * H, side: 'LONG', message }],
      }),
    );

    expect(host.textContent).toContain(message);
  });

  // L'OHLC ne dit pas l'ordre des prix dans une bougie : un trade tranché par la
  // convention n'est pas un fait mesuré, et l'écran le dit avant les chiffres.
  it('says how many trades were decided by convention, before the figures', () => {
    const host = mount(report({ total: stats({ trades: 2, decidedByConvention: 2 }) }));

    expect(host.querySelector('app-notice[data-tone="warning"]')?.textContent).toContain(
      '2 trades were decided by convention',
    );
  });

  it('says how many positions the exit behaviour held past their exit signal', () => {
    const host = mount(report({ simulation: { blockedExits: 1 } }));

    expect(host.querySelector('app-notice[data-tone="warning"]')?.textContent).toContain(
      '1 position was held past',
    );
  });

  it('shows no warning when the simulation decided nothing alone', () => {
    expect(mount(report()).querySelector('app-notice')).toBeNull();
  });

  // Un trade refermé par son stop et un autre par son signal se lisaient pareil.
  it('says how each trade entered and left', () => {
    const host = mount(
      report({
        trades: [
          trade(
            2 * H,
            3 * H,
            98,
            { gross: -2, net: -2.1 },
            { exits: [leg(3 * H, 98, 'stop-loss')] },
          ),
        ],
      }),
    );

    expect(host.querySelector('.how')?.textContent?.trim()).toBe('Signal entry · stop-loss #1');
  });

  // Le cas courant ne se dit pas, et la liste le dit pour une stratégie qui pose des ordres.
  it('leaves a signal-in, signal-out trade without a note, and says what that means', () => {
    const plain = report({ trades: [trade(2 * H, 3 * H, 101, { gross: 1, net: 0.9 })] });

    expect(mount(plain).querySelector('.how')).toBeNull();
    expect(mount(plain, ['LONG'], { ...NONE, stopLosses: true }).textContent).toContain(
      'A trade without a note entered and left on a signal.',
    );
    expect(mount(plain, ['LONG'], NONE).textContent).not.toContain('without a note');
  });

  it('says an exit price is an average when the trade left in several steps', () => {
    const host = mount(
      report({
        trades: [
          trade(
            2 * H,
            4 * H,
            103,
            { gross: 3, net: 2.9 },
            {
              exits: [
                { ...leg(3 * H, 102, 'take-profit'), fraction: 0.5 },
                { ...leg(4 * H, 104, 'take-profit'), fraction: 0.5 },
              ],
            },
          ),
        ],
      }),
    );

    expect(host.textContent?.replace(/\s+/g, ' ')).toContain('→ avg 103');
  });

  const row = (host: HTMLElement, label: string) =>
    [...host.querySelectorAll('tbody tr')]
      .find((tr) => tr.querySelector('th')?.textContent?.trim() === label)
      ?.querySelectorAll('td');

  /**
   * Un stop qui ne s'est jamais déclenché est une information : la ligne reste, à zéro,
   * pour une stratégie qui en pose. Une stratégie à signaux seuls n'a pas ces lignes.
   */
  it('counts limit entries and protection exits, zero included, for a strategy that places orders', () => {
    const guarded = mount(
      report({
        long: stats({
          latentEntries: 1,
          exitsByReason: { signal: 0, 'stop-loss': 2, 'take-profit': 0 },
        }),
        total: stats({
          latentEntries: 1,
          exitsByReason: { signal: 0, 'stop-loss': 2, 'take-profit': 0 },
        }),
      }),
      ['LONG'],
      { limitEntries: true, stopLosses: true, takeProfits: true },
    );
    expect(
      [...(row(guarded, 'Stop-loss exits') ?? [])].map((td) => td.textContent?.trim()),
    ).toEqual(['2', '2']);
    expect(
      [...(row(guarded, 'Take-profit exits') ?? [])].map((td) => td.textContent?.trim()),
    ).toEqual(['0', '0']);
    expect(row(guarded, 'Limit entries')?.length).toBe(2);

    expect(row(mount(report(), ['LONG'], NONE), 'Stop-loss exits')).toBeUndefined();
  });

  // Mesuré le 2026-11-26 : une paire à stop et à cible, sans latent, affichait `Limit entries 0 0 0`.
  it('leaves out the row of an order kind the strategy does not place', () => {
    const host = mount(report(), ['LONG'], { ...NONE, stopLosses: true, takeProfits: true });

    expect(row(host, 'Limit entries')).toBeUndefined();
    expect(row(host, 'Stop-loss exits')).toBeDefined();
    expect(row(host, 'Take-profit exits')).toBeDefined();
  });

  it('only shows the sides the strategy evaluates', () => {
    const host = mount(report(), ['LONG']);

    expect([...host.querySelectorAll('thead th')].map((th) => th.textContent?.trim())).toEqual([
      '',
      'Long',
      'Total',
    ]);
  });
  describe('by entry', () => {
    const group = (
      branches: number[] | null,
      trades: number,
      realizedNetPercent: number,
    ): BacktestEntryGroup => ({
      side: 'LONG',
      entry: { kind: 'signal', branches },
      trades,
      wins: trades,
      losses: 0,
      breakeven: 0,
      winRatePercent: 100,
      realizedNetPercent,
    });
    const rowsOf = (host: HTMLElement) =>
      [...host.querySelectorAll<HTMLElement>('.entries tbody tr')].map((row) =>
        [...row.children].map((cell) => cell.textContent?.trim()),
      );

    it('shows the result of each branch of a top OR, as the bot grouped it', () => {
      const host = mount(report({ byEntryCause: [group([0], 40, 3.5), group([0, 2], 40, -1.25)] }));

      expect(host.querySelector('.entries thead th')?.textContent?.trim()).toBe('Long');
      expect(rowsOf(host)).toEqual([
        ['Branch 1', '40', '100%', '+3.50%'],
        ['Branches 1 + 3', '40', '100%', '-1.25%'],
      ]);
    });

    // Une branche entrée quatre fois existe : la cacher ferait croire que les autres font tout le côté.
    it('greys out a group with few trades instead of hiding it, and says why', () => {
      const host = mount(report({ byEntryCause: [group([0], 4, 3.5), group([1], 40, 2)] }));

      const rows = host.querySelectorAll('.entries tbody tr');
      expect(rows[0]?.classList).toContain('thin');
      expect(rows[0]?.querySelector('.up')).toBeNull();
      expect(rows[1]?.classList).not.toContain('thin');
      expect(rows[1]?.querySelector('.up')).not.toBeNull();
      expect(host.textContent).toContain('Greyed rows have fewer than 30 trades');
    });

    // Étape 3c : les noms viennent de la stratégie envoyée avec le rapport, qui ne porte que les places.
    it('names a branch by the name its group has in the strategy sent with the report', () => {
      const close = {
        type: 'comparison',
        operator: 'GT',
        left: { type: 'price', field: 'close' },
        right: { type: 'number', value: 1 },
      } as const;
      const named = {
        ...STRATEGY,
        long: {
          signals: {
            enabled: true,
            entry: {
              type: 'logical',
              operator: 'OR',
              conditions: [
                { type: 'logical', operator: 'AND', label: 'Breakout', conditions: [close] },
                close,
                close,
              ],
            },
          },
        },
      } as IExchangeStrategy;

      const host = mount(
        report({
          byEntryCause: [group([0], 40, 3.5), group([0, 2], 40, -1.25)],
          trades: [
            trade(
              2 * H,
              3 * H,
              101,
              { gross: 1, net: 0.9 },
              {
                entryCause: { kind: 'signal', branches: [0] },
              },
            ),
          ],
        }),
        ['LONG', 'SHORT'],
        NONE,
        named,
      );

      expect(rowsOf(host).map((row) => row[0])).toEqual(['Breakout', 'Breakout + Branch 3']);
      expect(host.querySelector('.how')?.textContent?.trim()).toBe('Breakout · exit rule');
    });

    it('has no section for a rule whose trades all entered the same way', () => {
      const host = mount(report({ byEntryCause: [group(null, 2, 1)] }));

      expect(host.querySelector('.entries')).toBeNull();
      expect(host.textContent).not.toContain('By entry');
    });
  });
});
