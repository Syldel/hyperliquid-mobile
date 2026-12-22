import { ElementRef, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, Router } from '@angular/router';
import { AuthService } from '@auth/auth.service';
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
import { BehaviorSubject, of, Subject } from 'rxjs';
import { StrategyLibraryService } from '../../../strategies/services/strategy-library.service';
import { ExpressionsPaneService } from '../../services/expressions-pane.service';
import { StrategyPositionsPaneService } from '../../services/strategy-positions-pane.service';
import { StrategySignalsOverlayService } from '../../services/strategy-signals-overlay.service';
import { WatchlistSyncService } from '../../services/watchlist-sync.service';
import { WatchlistService } from '../../services/watchlist.service';
import { WatchlistDetailPage } from './watchlist-detail.page';

/**
 * ============================================================================
 * QUITTER UN CHART : PLUS RIEN NE LE TOUCHE UNE FOIS DÉTRUIT
 *
 * `chart.remove()` annule le dessin prévu, mais n'empêche pas d'en planifier un autre : sur un chart avec
 * axes, tout appel ultérieur (`detach`, `setData`, `fitContent`…) dessine sur un canvas libéré, et
 * lightweight-charts 5.2.0 lève « Object is disposed » à l'image suivante, hors de toute pile de l'app
 * (mesuré le 2026-12-22).
 *
 * La bibliothèque et les surcouches sont les vraies. Ne sont remplacées que la surface de peinture, que jsdom
 * n'a pas, et les images d'animation, rejouées à la main pour que l'erreur remonte ici.
 * ============================================================================
 */
describe('WatchlistDetailPage — leaving a chart', () => {
  const HOUR = 3_600_000;
  const candles = Array.from({ length: 20 }, (_, i) => ({
    t: 1_797_000_000_000 + i * HOUR,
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

  let page: WatchlistDetailPage;
  /** Les images demandées et ni jouées ni annulées, comme les tient un navigateur. */
  let frames: Map<number, FrameRequestCallback>;
  /** Les lectures de bougies en attente chez Hyperliquid, et les analyses en attente chez le bot. */
  let candleReads: Subject<TimedCandles>[];
  let analyses: Subject<never>[];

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

  const answerCandles = async () => {
    candleReads.at(-1)!.next({ candles, readAt: Date.now() });
    candleReads.at(-1)!.complete();
    await settle();
  };

  beforeEach(() => {
    frames = new Map();
    candleReads = [];
    analyses = [];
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
            analyze: () => {
              analyses.push(new Subject<never>());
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
          useValue: { coinSnapshot: signal(null), failures: signal([]), reloadAll: () => {} },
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
        { provide: BotService, useValue: { indicators: () => [], transforms: () => [] } },
        { provide: UserService, useValue: {} },
      ],
    });

    page = TestBed.runInInjectionContext(() => new WatchlistDetailPage());
    page.coin.set('BTC');
    // La page se crée sans son gabarit : on lui donne l'élément où elle construit son chart.
    const host = document.createElement('div');
    Object.defineProperty(host, 'clientWidth', { value: 300 });
    Object.assign(page, { chartEl: signal(new ElementRef(host)) });
    TestBed.tick();
    page.loadData();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  // Une image encore prévue au moment de la destruction masque le défaut : la bibliothèque la croit toujours en
  // attente et n'en planifie pas d'autre. C'est le chart au repos, caché dans la pile, qui échouait.
  it('draws nothing more once an idle chart is destroyed', async () => {
    void page.fetchFn()();
    await answerCandles();
    paint();

    page.ngOnDestroy();

    expect(paint).not.toThrow();
  });

  it('ignores candles that arrive after it was left', async () => {
    void page.fetchFn()();
    paint();

    page.ngOnDestroy();
    await answerCandles();

    expect(paint).not.toThrow();
    expect(page.currentPrice()).toBe('—');
  });

  // Le repli sur des bougies nues est une requête de plus à Hyperliquid, pour un chart que personne ne regarde.
  it('does not ask for bare candles when the bot fails after it was left', async () => {
    page.activeIndicators.set([ema]);
    void page.fetchFn()();
    await settle();
    expect(analyses).toHaveLength(1);

    page.ngOnDestroy();
    analyses[0].error(new Error('bot down'));
    await settle();

    expect(candleReads).toHaveLength(0);
  });
});
