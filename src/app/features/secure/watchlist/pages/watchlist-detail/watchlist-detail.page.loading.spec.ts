import { HttpErrorResponse } from '@angular/common/http';
import { ElementRef, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, Router } from '@angular/router';
import { AuthService } from '@auth/auth.service';
import { ToastController } from '@ionic/angular/standalone';
import { AppLifecycleService } from '@services/app-lifecycle.service';
import { BotService } from '@services/bot.service';
import { ChartAnalysisService } from '@services/chart-analysis.service';
import { HyperliquidCacheService } from '@services/hyperliquid-cache.service';
import { HyperliquidCandleService, type TimedCandles } from '@services/hyperliquid-candle.service';
import { HyperliquidMarketService } from '@services/hyperliquid-market.service';
import { UserService } from '@services/user.service';
import type { ActiveIndicator } from '@shared/components/indicator-picker/models/indicator.model';
import { IndicatorOverlayService } from '@shared/components/indicator-picker/services/indicator-overlay.service';
import type { CandleSnapshot } from '@syldel/hl-shared-types';
import type {
  AnalysisRequest,
  AnalysisResponse,
  IExchangeStrategy,
} from '@syldel/trading-shared-types';
import { BehaviorSubject, of, Subject } from 'rxjs';
import { StrategyLibraryService } from '../../../strategies/services/strategy-library.service';
import { ExpressionsPaneService } from '../../services/expressions-pane.service';
import { StrategyPositionsPaneService } from '../../services/strategy-positions-pane.service';
import { StrategySignalsOverlayService } from '../../services/strategy-signals-overlay.service';
import { WatchlistSyncService } from '../../services/watchlist-sync.service';
import { WatchlistService } from '../../services/watchlist.service';
import type { BotPairBacktest } from '../../utils/bot-pair-backtest.util';
import { NO_CANDLES } from '../../utils/chart-failure.util';
import { WatchlistDetailPage } from './watchlist-detail.page';

/**
 * ============================================================================
 * CE QUE LE CHART DEMANDE, ET CE QU'IL MONTRE QUAND ÇA ÉCHOUE
 *
 * Deux règles, nées de défauts vus le 2026-12-25 :
 *
 * - **la requête porte tout ce qui est attaché.** Une paire du bot ouverte seule n'était jamais demandée au
 *   bot, et un indicateur masqué pendant un changement d'intervalle ne se traçait plus une fois réaffiché ;
 * - **rien ne reste d'un autre intervalle.** Un échec complet laissait les bougies et le backtest du 2H sous
 *   un sélecteur en 30m, et la réponse vide d'un intervalle quitté posait une erreur sur un chart juste.
 *
 * Comme dans `watchlist-detail.page.teardown.spec.ts`, la bibliothèque et les surcouches sont les vraies.
 * ============================================================================
 */
describe('WatchlistDetailPage — loading a chart', () => {
  const HOUR = 3_600_000;
  // Récentes : l'en-tête ne lit que les bougies de la fenêtre affichée, qui finit maintenant.
  const lastOpen = Math.floor(Date.now() / (4 * HOUR)) * 4 * HOUR;
  const candles = Array.from({ length: 20 }, (_, i) => ({
    t: lastOpen - (19 - i) * 4 * HOUR,
    o: '10',
    h: '12',
    l: '9',
    c: '11',
    v: '5',
  })) as CandleSnapshot[];
  const ema: ActiveIndicator = {
    id: 'ema-a',
    request: { name: 'ema', period: 9 },
    visible: true,
    color: '#2962FF',
  };
  const strategy: IExchangeStrategy = {
    name: 'Bot strategy',
    shortname: 'advanced-rules',
    exitBehavior: 'STRATEGY_SIGNAL',
    long: {
      signals: { enabled: true, entry: { type: 'logical', operator: 'AND', conditions: [] } },
    },
  };
  const botPair: BotPairBacktest = {
    id: 'bot-pair',
    name: 'Bot strategy',
    exchangeKey: 'hyperliquid',
    pairName: 'BTC',
    interval: '1h',
    strategy,
  } as BotPairBacktest;

  let page: WatchlistDetailPage;
  /** Les images demandées et ni jouées ni annulées, comme les tient un navigateur. */
  let frames: Map<number, FrameRequestCallback>;
  /** Les lectures de bougies en attente chez Hyperliquid, et les analyses en attente chez le bot. */
  let candleReads: Subject<TimedCandles>[];
  let analyses: Subject<AnalysisResponse>[];
  /** Ce que chaque analyse a demandé, dans l'ordre. */
  let asked: AnalysisRequest[];

  const settle = async () => {
    for (let i = 0; i < 5; i += 1) await new Promise((resolve) => setTimeout(resolve, 0));
  };

  /** Joue les images demandées, y compris celles qu'elles demandent, jusqu'à ce qu'il n'en reste plus. */
  const paint = () => {
    while (frames.size > 0) {
      const [id, draw] = frames.entries().next().value!;
      frames.delete(id);
      draw(0);
    }
  };

  /** Lance le chargement que la page vient de préparer, comme le fait le layout. */
  const load = async () => {
    void page.fetchFn()();
    await settle();
  };

  const answerCandles = async (served = candles, read = candleReads.at(-1)!) => {
    read.next({ candles: served, readAt: Date.now() });
    read.complete();
    await settle();
  };

  const answerAnalysis = async (index: number, served = candles) => {
    analyses[index].next({
      candles: served.map((c) => ({
        time: c.t,
        open: Number(c.o),
        high: Number(c.h),
        low: Number(c.l),
        close: Number(c.c),
        volume: Number(c.v),
      })),
      candlesAgeMs: 0,
      indicators: { ema: served.map((c) => ({ time: c.t, value: 10 })) },
      expressions: {},
      strategies: (asked[index].strategies ?? []).map(({ id, name }) => ({
        id,
        name,
        signals: [],
        report: { trades: [], openPositions: [], carriedIn: [] },
      })),
    } as unknown as AnalysisResponse);
    analyses[index].complete();
    await settle();
  };

  const fail = async (call: Pick<Subject<never>, 'error'>, status = 0) => {
    call.error(new HttpErrorResponse({ status }));
    await settle();
  };

  const toasts = () =>
    (TestBed.inject(ToastController) as unknown as { messages: string[] }).messages;

  beforeEach(() => {
    frames = new Map();
    candleReads = [];
    analyses = [];
    asked = [];
    let lastFrame = 0;
    vi.stubGlobal('requestAnimationFrame', (draw: FrameRequestCallback) => {
      frames.set(++lastFrame, draw);
      return lastFrame;
    });
    vi.stubGlobal('cancelAnimationFrame', (id: number) => frames.delete(id));
    // Une surface qui accepte tout et ne peint rien : seule la vie du chart compte ici.
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(function (
      this: HTMLCanvasElement,
    ) {
      return new Proxy({ canvas: this } as Record<string | symbol, unknown>, {
        get: (target, key) =>
          key in target ? target[key] : key === 'measureText' ? () => ({ width: 10 }) : () => {},
      }) as never;
    });

    TestBed.configureTestingModule({
      providers: [
        IndicatorOverlayService,
        StrategySignalsOverlayService,
        StrategyPositionsPaneService,
        ExpressionsPaneService,
        {
          provide: HyperliquidCandleService,
          useValue: {
            getCandlesWithTime: () => {
              candleReads.push(new Subject<TimedCandles>());
              return candleReads.at(-1)!;
            },
          },
        },
        {
          provide: ChartAnalysisService,
          useValue: {
            analyze: (request: AnalysisRequest) => {
              asked.push(request);
              analyses.push(new Subject<AnalysisResponse>());
              return analyses.at(-1)!;
            },
          },
        },
        {
          provide: HyperliquidMarketService,
          useValue: { resolveToProtocolName: (coin: string) => of(coin) },
        },
        {
          provide: HyperliquidCacheService,
          useValue: {
            coinSnapshot: signal(null),
            failures: signal([]),
            reloadAll: () => {},
            updateConfig: () => {},
          },
        },
        {
          provide: AuthService,
          useValue: { currentAddress: signal('0xaaa'), ready$: new BehaviorSubject(true) },
        },
        {
          provide: WatchlistService,
          useValue: { getByCoin: () => undefined, watchlist: signal(null) },
        },
        { provide: StrategyLibraryService, useValue: { getById: () => undefined } },
        {
          provide: ActivatedRoute,
          useValue: { snapshot: { paramMap: new Map(), queryParamMap: new Map() } },
        },
        { provide: Router, useValue: { navigate: async () => true } },
        { provide: AppLifecycleService, useValue: { foregroundCount: signal(0) } },
        { provide: WatchlistSyncService, useValue: {} },
        {
          provide: BotService,
          useValue: {
            indicators: () => [],
            transforms: () => [],
            buildIndicatorKey: ({ name }: { name: string }) => name,
            getIndicatorMeta: (name: string) => of({ name, overlay: true }),
          },
        },
        { provide: UserService, useValue: {} },
      ],
    });

    page = TestBed.runInInjectionContext(() => new WatchlistDetailPage());
    page.coin.set('BTC');
    // La page se crée sans son gabarit : on lui donne l'élément où elle construit son chart.
    const host = document.createElement('div');
    Object.defineProperty(host, 'clientWidth', { value: 300 });
    // Une hauteur : sans elle, la page ne recale pas la plage affichée après la mise en page.
    host.getBoundingClientRect = () => ({ width: 300, height: 400 }) as DOMRect;
    Object.assign(page, { chartEl: signal(new ElementRef(host)) });
    TestBed.tick();
    page.loadData();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  describe('what it asks the bot', () => {
    it('backtests a bot pair that is the only thing attached', async () => {
      page.botPair.set(botPair);
      await load();

      expect(asked).toHaveLength(1);
      expect(asked[0].strategies?.map(({ id }) => id)).toEqual(['bot-pair']);

      await answerAnalysis(0);
      expect(page.visibleStrategyResults()).toHaveLength(1);
    });

    // Sur d'autres bougies, ce serait une autre stratégie : la page le dit, et ne demande rien.
    it('reads bare candles when the bot pair runs on another interval', async () => {
      page.botPair.set(botPair);
      page.onIntervalChange('4h');
      await load();

      expect(asked).toHaveLength(0);
      expect(candleReads).toHaveLength(1);
      expect(page.botPairOffInterval()).toBe(botPair);
    });

    it('asks for a hidden indicator, so that showing it again draws it at once', async () => {
      const render = vi.spyOn(TestBed.inject(IndicatorOverlayService), 'render');
      page.activeIndicators.set([{ ...ema, visible: false }]);
      page.onIntervalChange('4h');
      await load();

      expect(asked.map(({ indicators }) => indicators)).toEqual([[ema.request]]);
      await answerAnalysis(0);
      expect(render).not.toHaveBeenCalled();

      page.toggleIndicatorVisibility(ema.id);
      expect(render).toHaveBeenCalledOnce();
      expect(asked).toHaveLength(1);
    });

    it('reads bare candles when nothing is attached', async () => {
      await load();

      expect(asked).toHaveLength(0);
      expect(candleReads).toHaveLength(1);
    });
  });

  describe('when no candle can be read', () => {
    const loadThenFail = async () => {
      page.botPair.set(botPair);
      page.activeIndicators.set([ema]);
      await load();
      await answerAnalysis(0);
      expect(page.visibleStrategyResults()).toHaveLength(1);
      expect(page.currentPrice()).not.toBe('—');

      page.onIntervalChange('4h');
      await load();
      await fail(analyses[1]);
      await fail(candleReads[0]);
    };

    it('keeps nothing of the previous interval', async () => {
      const removed = vi.spyOn(TestBed.inject(IndicatorOverlayService), 'remove');
      await loadThenFail();

      expect(page.visibleStrategyResults()).toEqual([]);
      expect(page.currentPrice()).toBe('—');
      expect(page.candlesAsOf()).toBeNull();
      expect(removed).toHaveBeenCalledWith(ema.id);
    });

    it('says why', async () => {
      await loadThenFail();

      expect(page.chartFailure()).toMatchObject({
        tone: 'danger',
        detail: 'No connection, or the server did not answer.',
      });
      expect(page.loading()).toBe(false);
    });

    // « Chart loaded without indicators » serait faux : il n'y a pas de chart.
    it('does not announce a chart without indicators', async () => {
      await loadThenFail();

      expect(toasts()).toEqual([]);
    });

    // Le repli a répondu, et il n'a rien : là non plus, il n'y a pas de chart.
    it('does not announce a chart without indicators when the period has no candles', async () => {
      page.activeIndicators.set([ema]);
      await load();
      await fail(analyses[0]);
      await answerCandles([]);

      expect(page.chartFailure()).toBe(NO_CANDLES);
      expect(toasts()).toEqual([]);
    });

    // lightweight-charts lève « Value is null » quand on lui demande une plage sans aucune bougie.
    it('does not ask an empty chart for the previous range', async () => {
      await loadThenFail();

      expect(paint).not.toThrow();
    });

    it('draws the chart again once the candles are read', async () => {
      await loadThenFail();
      page.loadData();
      await load();
      await answerAnalysis(2);

      expect(page.chartFailure()).toBeNull();
      expect(page.currentPrice()).not.toBe('—');
      expect(paint).not.toThrow();
    });

    it('tells a period without candles from a failure', async () => {
      await load();
      await answerCandles([]);

      expect(page.chartFailure()).toBe(NO_CANDLES);
    });
  });

  describe('when an answer comes back for an interval that was left', () => {
    it('ignores an analysis without candles', async () => {
      page.activeIndicators.set([ema]);
      await load();
      page.onIntervalChange('4h');
      await load();
      await answerAnalysis(0, []);
      await answerAnalysis(1);

      expect(page.chartFailure()).toBeNull();
      expect(page.currentPrice()).not.toBe('—');
    });

    it('ignores bare candles that are missing', async () => {
      await load();
      page.onIntervalChange('4h');
      await load();
      await answerCandles([], candleReads[0]);
      await answerCandles(candles, candleReads[1]);

      expect(page.chartFailure()).toBeNull();
      expect(page.currentPrice()).not.toBe('—');
    });

    it('does not announce its missing indicators', async () => {
      page.activeIndicators.set([ema]);
      await load();
      await fail(analyses[0]);
      page.onIntervalChange('4h');
      await load();
      await answerCandles(candles, candleReads[0]);

      expect(toasts()).toEqual([]);
    });
  });

  it('announces a chart without indicators when only the analysis fails', async () => {
    page.activeIndicators.set([ema]);
    await load();
    await fail(analyses[0]);
    await answerCandles();

    expect(page.chartFailure()).toBeNull();
    expect(toasts()).toEqual([
      'Chart loaded without indicators — the analysis service did not respond.',
    ]);
  });
});
