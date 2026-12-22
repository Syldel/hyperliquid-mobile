import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, Router } from '@angular/router';
import { AuthService } from '@auth/auth.service';
import { ToastController } from '@ionic/angular/standalone';
import { AppLifecycleService } from '@services/app-lifecycle.service';
import { BotService } from '@services/bot.service';
import { ConfigService } from '@services/config.service';
import { HyperliquidCacheService } from '@services/hyperliquid-cache.service';
import { UserService } from '@services/user.service';
import type { ActiveIndicator } from '@shared/components/indicator-picker/models/indicator.model';
import { IndicatorOverlayService } from '@shared/components/indicator-picker/services/indicator-overlay.service';
import { BehaviorSubject } from 'rxjs';
import { StrategyLibraryService } from '../../../strategies/services/strategy-library.service';
import { ExpressionsPaneService } from '../../services/expressions-pane.service';
import { StrategyPositionsPaneService } from '../../services/strategy-positions-pane.service';
import { StrategySignalsOverlayService } from '../../services/strategy-signals-overlay.service';
import { WatchlistSyncService } from '../../services/watchlist-sync.service';
import { WatchlistService } from '../../services/watchlist.service';
import { WatchlistDetailPage } from './watchlist-detail.page';

/**
 * Sous quel nom le chart demande une paire, au bot comme à Hyperliquid.
 *
 * Le bot transmet `symbol` tel quel. Sous le nom affiché d'une paire spot, Hyperliquid répond `500`, et le
 * bot relance deux fois à 60 s d'écart : le chart restait plus de deux minutes en chargement avant son
 * repli. Seul le réseau est remplacé ici, pour lire les requêtes telles qu'elles partent.
 */
describe('WatchlistDetailPage — the market name it asks for', () => {
  const HL = 'https://api.test/info';
  const ANALYSIS = 'http://bot.test/analysis';
  const SPOT_META = {
    tokens: [
      { index: 0, name: 'USDC', szDecimals: 8 },
      { index: 150, name: 'HYPE', szDecimals: 2 },
    ],
    universe: [{ name: '@107', tokens: [150, 0], index: 107, isCanonical: false }],
  };
  const ema: ActiveIndicator = {
    id: 'ema-a',
    request: { name: 'ema', period: 9 },
    visible: true,
    color: '#2962FF',
  };

  let http: HttpTestingController;
  let page: WatchlistDetailPage;
  let toasts: string[];

  /** Les requêtes suivent des promesses : on leur laisse le temps de partir. */
  const settle = async () => {
    for (let i = 0; i < 5; i += 1) await new Promise((resolve) => setTimeout(resolve, 0));
  };

  /** Ouvre le chart de `coin` avec une EMA visible, et lance son chargement sans l'attendre. */
  const load = async (coin: string): Promise<void> => {
    const overlay = { reset: () => {}, clear: () => {}, render: () => {}, remove: () => {} };
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        {
          provide: ConfigService,
          useValue: { hyperliquidPublicUrl: 'https://api.test', botServiceUrl: 'http://bot.test' },
        },
        {
          provide: WatchlistService,
          useValue: { load: async () => {}, getByCoin: () => undefined, items: signal([]) },
        },
        {
          provide: AuthService,
          useValue: { currentAddress: signal('0xaaa'), ready$: new BehaviorSubject(true) },
        },
        { provide: StrategyLibraryService, useValue: { getById: () => undefined } },
        {
          provide: ActivatedRoute,
          useValue: { snapshot: { paramMap: new Map(), queryParamMap: new Map() } },
        },
        { provide: Router, useValue: {} },
        { provide: AppLifecycleService, useValue: { foregroundCount: signal(0) } },
        { provide: WatchlistSyncService, useValue: {} },
        {
          provide: HyperliquidCacheService,
          useValue: { coinSnapshot: signal(null), failures: signal([]), reloadAll: () => {} },
        },
        { provide: BotService, useValue: { indicators: () => [], transforms: () => [] } },
        { provide: UserService, useValue: {} },
        { provide: IndicatorOverlayService, useValue: overlay },
        { provide: StrategySignalsOverlayService, useValue: overlay },
        { provide: StrategyPositionsPaneService, useValue: overlay },
        { provide: ExpressionsPaneService, useValue: overlay },
      ],
    });
    http = TestBed.inject(HttpTestingController);
    toasts = (TestBed.inject(ToastController) as unknown as { messages: string[] }).messages;
    page = TestBed.runInInjectionContext(() => new WatchlistDetailPage());
    page.coin.set(coin);
    page.activeIndicators.set([ema]);
    page.loadData();
    void page.fetchFn()();
    await settle();
  };

  afterEach(() => http.verify());

  it('asks the bot for a spot pair under its protocol name', async () => {
    await load('HYPE/USDC');
    http.expectOne(HL).flush(SPOT_META);
    await settle();

    const call = http.expectOne(ANALYSIS);
    expect(call.request.body).toMatchObject({ symbol: '@107', indicators: [ema.request] });
    call.flush({ candles: [], indicators: {}, strategies: [] });
  });

  // Le repli sur des bougies nues est ce qui reste d'un chart quand le bot échoue : il doit marcher aussi.
  it('falls back on the candles of the same spot pair when the bot fails', async () => {
    await load('HYPE/USDC');
    http.expectOne(HL).flush(SPOT_META);
    await settle();
    http.expectOne(ANALYSIS).flush('boom', { status: 500, statusText: 'Server Error' });
    await settle();

    const call = http.expectOne(HL);
    expect(call.request.body).toMatchObject({ type: 'candleSnapshot', req: { coin: '@107' } });
    call.flush([]);
  });

  it.each(['BTC', 'xyz:BRENTOIL'])('asks for %s as it is, and nothing else', async (coin) => {
    await load(coin);

    http.expectNone(HL);
    const call = http.expectOne(ANALYSIS);
    expect(call.request.body).toMatchObject({ symbol: coin });
    call.flush({ candles: [], indicators: {}, strategies: [] });
  });

  // Le nom n'a pas pu être lu : le bot n'a rien refusé, et l'accuser enverrait chercher du mauvais côté.
  it('shows the error, without blaming the analysis service, when the name cannot be read', async () => {
    await load('HYPE/USDC');
    http.expectOne(HL).flush('boom', { status: 500, statusText: 'Server Error' });
    await settle();

    http.expectNone(ANALYSIS);
    expect(page.hasError()).toBe(true);
    expect(page.loading()).toBe(false);
    expect(toasts).toEqual([]);
  });
});
