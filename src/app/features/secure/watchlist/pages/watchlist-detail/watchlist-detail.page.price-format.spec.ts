import { ElementRef, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, Router } from '@angular/router';
import { AuthService } from '@auth/auth.service';
import { AppLifecycleService } from '@services/app-lifecycle.service';
import { BotService } from '@services/bot.service';
import { ChartAnalysisService } from '@services/chart-analysis.service';
import { HyperliquidCacheService } from '@services/hyperliquid-cache.service';
import { HyperliquidCandleService } from '@services/hyperliquid-candle.service';
import { HyperliquidMarketService } from '@services/hyperliquid-market.service';
import { UserService } from '@services/user.service';
import { IndicatorOverlayService } from '@shared/components/indicator-picker/services/indicator-overlay.service';
import type { CandleSnapshot } from '@syldel/hl-shared-types';
import { BehaviorSubject, of } from 'rxjs';
import { StrategyLibraryService } from '../../../strategies/services/strategy-library.service';
import { ExpressionsPaneService } from '../../services/expressions-pane.service';
import { StrategyPositionsPaneService } from '../../services/strategy-positions-pane.service';
import { StrategySignalsOverlayService } from '../../services/strategy-signals-overlay.service';
import { WatchlistSyncService } from '../../services/watchlist-sync.service';
import { WatchlistService } from '../../services/watchlist.service';
import { WatchlistDetailPage } from './watchlist-detail.page';

/**
 * Ce que le chart écrit de ses prix, en tête et sur l'axe. lightweight-charts est la vraie : seule la surface de peinture est remplacée, et
 * elle garde les textes qu'on lui demande d'écrire.
 */
describe('WatchlistDetailPage — the prices it shows', () => {
  let painted: string[];
  let frames: FrameRequestCallback[];

  const candlesAt = (last: string): CandleSnapshot[] =>
    ['88.5', '88.621', last].map((c, i) => ({
      t: 1_797_000_000_000 + i * 3_600_000,
      o: c,
      h: c,
      l: c,
      c,
      v: '5',
    })) as CandleSnapshot[];

  beforeEach(() => {
    painted = [];
    frames = [];
    vi.stubGlobal('requestAnimationFrame', (draw: FrameRequestCallback) => frames.push(draw));
    vi.stubGlobal('cancelAnimationFrame', () => {});
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(function (
      this: HTMLCanvasElement,
    ) {
      const known: Record<string | symbol, unknown> = {
        canvas: this,
        measureText: () => ({ width: 10 }),
        fillText: (text: string) => painted.push(text),
      };
      return new Proxy(known, {
        get: (target, key) => (key in target ? target[key] : () => {}),
      }) as never;
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('writes the last price with the decimals of the market, on the axis and above the chart', async () => {
    const overlay = new Proxy({}, { get: () => () => {} });
    TestBed.configureTestingModule({
      providers: [
        { provide: IndicatorOverlayService, useValue: overlay },
        { provide: StrategySignalsOverlayService, useValue: overlay },
        { provide: StrategyPositionsPaneService, useValue: overlay },
        { provide: ExpressionsPaneService, useValue: overlay },
        {
          provide: HyperliquidCandleService,
          useValue: {
            getCandlesWithTime: () => of({ candles: candlesAt('88.618'), readAt: Date.now() }),
          },
        },
        { provide: ChartAnalysisService, useValue: {} },
        { provide: HyperliquidMarketService, useValue: {} },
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
    const page = TestBed.runInInjectionContext(() => new WatchlistDetailPage());
    page.coin.set('xyz:BRENTOIL');
    // La page se crée sans son gabarit : on lui donne l'élément où elle construit son chart.
    const host = document.createElement('div');
    Object.defineProperty(host, 'clientWidth', { value: 300 });
    Object.assign(page, { chartEl: signal(new ElementRef(host)) });
    TestBed.tick();
    page.loadData();

    await page.fetchFn()();
    while (frames.length > 0) frames.shift()!(0);

    expect(painted).toContain('88.618');
    expect(painted).not.toContain('88.62');
    expect(page.currentPrice()).toBe('88.618');
    expect(page.priceChangeAbs()).toBe('+0.118');
    page.ngOnDestroy();
  });
});
