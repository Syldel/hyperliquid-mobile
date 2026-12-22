import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { signal, type WritableSignal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, Router } from '@angular/router';
import { AuthService } from '@auth/auth.service';
import { ToastController } from '@ionic/angular/standalone';
import { AppLifecycleService } from '@services/app-lifecycle.service';
import { BotService } from '@services/bot.service';
import { ConfigService } from '@services/config.service';
import { type HLCacheSource, HyperliquidCacheService } from '@services/hyperliquid-cache.service';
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
  /** Les paramètres de chaque ouverture de la liste des ordres. */
  let listed: unknown[];
  let failures: WritableSignal<HLCacheSource[]>;

  /** Les requêtes suivent des promesses : on leur laisse le temps de partir. */
  const settle = async () => {
    for (let i = 0; i < 5; i += 1) await new Promise((resolve) => setTimeout(resolve, 0));
  };

  /** Crée la page du chart de `coin`, avec une EMA visible, sans rien charger. */
  const create = (coin: string): void => {
    listed = [];
    failures = signal<HLCacheSource[]>([]);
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
        {
          provide: Router,
          useValue: {
            navigate: async (path: string[], extras: { queryParams: unknown }) => {
              if (path[0] === '/secure/open-orders') listed.push(extras.queryParams);
              return true;
            },
          },
        },
        { provide: AppLifecycleService, useValue: { foregroundCount: signal(0) } },
        { provide: WatchlistSyncService, useValue: {} },
        {
          provide: HyperliquidCacheService,
          useValue: { coinSnapshot: signal(null), failures, reloadAll: () => {} },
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
  };

  /** Lance le chargement du chart de `coin` sans l'attendre. */
  const load = async (coin: string): Promise<void> => {
    create(coin);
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

  // La liste des ordres range par le nom de l'exchange : filtrée sur `HYPE/USDC`, elle s'ouvrait vide.
  describe('opening the list of open orders', () => {
    it('filters it on the protocol name of a spot pair', async () => {
      create('HYPE/USDC');
      page.navigateToOpenOrders();
      http.expectOne(HL).flush(SPOT_META);
      await settle();

      expect(listed).toEqual([{ coin: '@107' }]);
    });

    it.each(['BTC', 'xyz:BRENTOIL'])(
      'filters it on %s as it is, and asks nothing',
      async (coin) => {
        create(coin);
        page.navigateToOpenOrders();
        await settle();

        http.expectNone(HL);
        expect(listed).toEqual([{ coin }]);
      },
    );

    // Une liste entière se lit ; une liste vide sous un nom qu'elle ne connaît pas dirait « aucun ordre ».
    it('opens it unfiltered when the name cannot be read', async () => {
      const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined);
      create('HYPE/USDC');
      page.navigateToOpenOrders();
      http.expectOne(HL).flush('boom', { status: 500, statusText: 'Server Error' });
      await settle();

      expect(listed).toEqual([{}]);
      expect(consoleError).toHaveBeenCalled();
      consoleError.mockRestore();
    });
  });

  it('says on the chart that the orders could not be matched to the pair', () => {
    create('HYPE/USDC');
    failures.set(['protocolName']);

    expect(page.accountReadFailures()).toBe('the name Hyperliquid gives this pair');
  });
});
