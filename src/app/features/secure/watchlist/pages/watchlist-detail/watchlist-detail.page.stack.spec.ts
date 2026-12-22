import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, Router } from '@angular/router';
import { AuthService } from '@auth/auth.service';
import { AppLifecycleService } from '@services/app-lifecycle.service';
import { BotService } from '@services/bot.service';
import { ConfigService } from '@services/config.service';
import {
  ACCOUNT_RELOAD_THROTTLE_MS,
  HyperliquidCacheService,
} from '@services/hyperliquid-cache.service';
import { UserService } from '@services/user.service';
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
 * ============================================================================
 * PLUSIEURS CHARTS DANS LA PILE IONIC, UN SEUL CACHE DES ORDRES
 *
 * Ionic garde vivante la page qu'on quitte en avançant, et ne rejoue pas son `ngOnInit` au retour.
 * `HyperliquidCacheService`, lui, est unique et ne connaît qu'une paire : celle du dernier chart ouvert.
 * Chart BTC, ordres ouverts, chart d'une autre paire, deux retours : le chart BTC dessinait les ordres et les
 * exécutions de l'autre, badge compris (2026-12-22).
 *
 * Le cache et la résolution des noms sont les vrais, et deux pages vivent en même temps sur le même cache :
 * seul le réseau est remplacé. Ce qui se peint sur le canvas se vérifie à l'écran.
 * ============================================================================
 */
describe('WatchlistDetailPage — several charts in the Ionic stack', () => {
  const HL = 'https://api.test/info';
  const SPOT_META = {
    tokens: [
      { index: 0, name: 'USDC', szDecimals: 8 },
      { index: 150, name: 'HYPE', szDecimals: 2 },
    ],
    universe: [{ name: '@107', tokens: [150, 0], index: 107, isCanonical: false }],
  };
  /** Les ordres ouverts rendus par dex : le dex principal porte aussi ceux des paires spot. */
  const OPEN_ORDERS: Record<string, string[]> = {
    '': ['BTC', 'ETH', '@107'],
    xyz: ['xyz:BRENTOIL'],
  };
  const ACCOUNT_COINS = Object.values(OPEN_ORDERS).flat();

  let http: HttpTestingController;
  /** Les lectures parties vers Hyperliquid, dans l'ordre : leur type, et le dex ou le début demandé. */
  let asked: { type: string; dex?: string; startTime?: number }[];
  let params: Map<string, string>;
  /** Retient l'ouverture des charts tant qu'elle n'est pas tenue : une bibliothèque lente à se lire. */
  let libraryRead: Promise<void> | null;

  const answer = (body: { type: string; dex?: string }): object => {
    switch (body.type) {
      case 'spotMeta':
        return SPOT_META;
      case 'frontendOpenOrders':
        return OPEN_ORDERS[body.dex ?? ''].map((coin) => ({ coin, oid: 1 }));
      case 'historicalOrders':
        return ACCOUNT_COINS.map((coin) => ({ order: { coin, oid: 1 }, status: 'open' }));
      case 'userFillsByTime':
        return ACCOUNT_COINS.map((coin) => ({ coin, px: '1', sz: '1', side: 'B', time: 1 }));
      default:
        // Une lecture que ce scénario n'attend pas n'a pas de réponse inventée.
        throw new Error(`unexpected read: ${body.type}`);
    }
  };

  /** Laisse passer effets, ressources et promesses, et répond à chaque lecture partie entre-temps. */
  const settle = async (): Promise<void> => {
    for (let i = 0; i < 8; i += 1) {
      TestBed.tick();
      await new Promise((resolve) => setTimeout(resolve, 0));
      for (const call of http.match(HL)) {
        asked.push(call.request.body);
        call.flush(answer(call.request.body));
      }
    }
  };

  /** Avance vers le chart de `coin` : Ionic crée la page, lance `ngOnInit`, puis annonce le changement. */
  const push = async (coin: string, from?: WatchlistDetailPage): Promise<WatchlistDetailPage> => {
    params.set('coin', coin);
    const page = TestBed.runInInjectionContext(() => new WatchlistDetailPage());
    void page.ngOnInit();
    page.ionViewWillEnter();
    from?.ionViewWillLeave();
    await settle();
    return page;
  };

  /** Revient de `from` sur `page`, restée dans la pile : Ionic ne lui annonce que son entrée. */
  const back = async (from: WatchlistDetailPage, page: WatchlistDetailPage): Promise<void> => {
    page.ionViewWillEnter();
    from.ionViewWillLeave();
    await settle();
  };

  /** Les noms de marché que porte chaque liste du chart. */
  const shown = (page: WatchlistDetailPage) => {
    const snapshot = page.coinSnapshot();
    return {
      openOrders: snapshot?.openOrders.map((o) => o.coin),
      historicalOrders: snapshot?.historicalOrders.map((o) => o.order.coin),
      fills: snapshot?.fills.map((f) => f.coin),
    };
  };
  const everySource = (coin: string) => ({
    openOrders: [coin],
    historicalOrders: [coin],
    fills: [coin],
  });

  beforeEach(() => {
    asked = [];
    params = new Map();
    libraryRead = null;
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
          provide: AuthService,
          useValue: { currentAddress: signal('0xaaa'), ready$: new BehaviorSubject(true) },
        },
        {
          provide: WatchlistService,
          useValue: { load: async () => {}, getByCoin: () => undefined, watchlist: signal(null) },
        },
        {
          provide: StrategyLibraryService,
          useValue: { load: () => libraryRead ?? Promise.resolve(), getById: () => undefined },
        },
        {
          provide: ActivatedRoute,
          useValue: { snapshot: { paramMap: params, queryParamMap: new Map() } },
        },
        { provide: Router, useValue: { navigate: async () => true } },
        { provide: AppLifecycleService, useValue: { foregroundCount: signal(0) } },
        {
          provide: WatchlistSyncService,
          useValue: { chartOpened: () => {}, chartClosed: () => {} },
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
  });

  afterEach(() => http.verify());

  it.each([
    ['BTC', 'BTC', 'xyz:BRENTOIL'],
    ['xyz:BRENTOIL', 'xyz:BRENTOIL', 'HYPE/USDC'],
    ['HYPE/USDC', '@107', 'BTC'],
  ])(
    'shows the orders and fills of %s when coming back to it',
    async (coin, protocolName, next) => {
      const page = await push(coin);
      expect(shown(page)).toEqual(everySource(protocolName));

      const other = await push(next, page);
      // Tant qu'elle est cachée, elle ne porte pas non plus ceux du chart ouvert par-dessus.
      expect(page.coinSnapshot()).toBeNull();
      await back(other, page);

      expect(shown(page)).toEqual(everySource(protocolName));
      expect(page.accountPairNotRead()).toBe(false);
    },
  );

  // La période des exécutions suit la plage de chaque chart, et le dex sa paire : les deux sont au cache.
  it('takes back its own dex and its own fills period', async () => {
    const page = await push('xyz:BRENTOIL');
    page.onPresetChange(page.presets.find(({ days }) => days === 30)!);
    await settle();
    const other = await push('BTC', page);
    expect(TestBed.inject(HyperliquidCacheService).config()).toEqual({
      dex: '',
      fillsLookbackDays: 7,
    });

    await back(other, page);

    expect(TestBed.inject(HyperliquidCacheService).config()).toEqual({
      dex: 'xyz',
      fillsLookbackDays: 30,
    });
    expect(asked.at(-1)!.type).toBe('userFillsByTime');
    expect((Date.now() - asked.at(-1)!.startTime!) / 86_400_000).toBeCloseTo(30, 2);
  });

  // Hyperliquid limite par IP : un retour ne relit que ce que la paire change.
  describe('what coming back asks Hyperliquid', () => {
    it('is nothing when both pairs are read on the same dex', async () => {
      const page = await push('BTC');
      const other = await push('ETH', page);
      asked.length = 0;

      await back(other, page);

      expect(asked).toEqual([]);
      expect(shown(page)).toEqual(everySource('BTC'));
    });

    it('is only the open orders when the dex changes', async () => {
      const page = await push('BTC');
      const other = await push('xyz:BRENTOIL', page);
      asked.length = 0;

      await back(other, page);

      expect(asked.map(({ type }) => type)).toEqual(['frontendOpenOrders']);
    });

    // Le dex change et la minute est passée : deux raisons de relire les ordres ouverts, une seule lecture.
    it('is each source once when the last reading is more than a minute old', async () => {
      const page = await push('BTC');
      const other = await push('xyz:BRENTOIL', page);
      asked.length = 0;
      const later = Date.now() + ACCOUNT_RELOAD_THROTTLE_MS + 1;
      const clock = vi.spyOn(Date, 'now').mockReturnValue(later);

      await back(other, page);
      clock.mockRestore();

      expect(asked.map(({ type }) => type).sort()).toEqual([
        'frontendOpenOrders',
        'historicalOrders',
        'userFillsByTime',
      ]);
    });
  });

  // Son ouverture attend le stockage, parfois le réseau : elle peut finir quand on regarde un autre chart.
  it('does not take the place of the chart on screen when it finishes opening behind it', async () => {
    let read!: () => void;
    libraryRead = new Promise((resolve) => (read = resolve));
    const slow = await push('BTC');
    libraryRead = null;
    const onScreen = await push('xyz:BRENTOIL', slow);

    read();
    await settle();
    expect(shown(onScreen)).toEqual(everySource('xyz:BRENTOIL'));

    await back(onScreen, slow);
    expect(shown(slow)).toEqual(everySource('BTC'));
  });

  // Quittée puis retrouvée pendant cette même attente : c'est la fin de l'ouverture qui demande la paire.
  it('shows its own orders when it was left and found again before it finished opening', async () => {
    let read!: () => void;
    libraryRead = new Promise((resolve) => (read = resolve));
    const slow = await push('BTC');
    libraryRead = null;
    const other = await push('xyz:BRENTOIL', slow);
    await back(other, slow);

    read();
    await settle();

    expect(shown(slow)).toEqual(everySource('BTC'));
  });

  // Le cache ne sait pas où lire les ordres d'un outcome : il garde la paire d'avant. Ses ordres ne se
  // dessinent pas ici, et un chart nu ne doit pas passer pour « aucun ordre ».
  it('says that the orders of a pair the cache refuses are not shown', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const page = await push('BTC');

    const outcome = await push('#10', page);

    expect(outcome.coinSnapshot()).toBeNull();
    expect(outcome.accountPairNotRead()).toBe(true);
    expect(consoleError).toHaveBeenCalledWith(expect.stringContaining('not selected'));
    consoleError.mockRestore();
  });
});
