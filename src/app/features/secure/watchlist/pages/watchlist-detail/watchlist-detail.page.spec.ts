import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, Router } from '@angular/router';
import { AuthService } from '@auth/auth.service';
import { ToastController } from '@ionic/angular/standalone';
import { AppLifecycleService } from '@services/app-lifecycle.service';
import { BotService } from '@services/bot.service';
import { ChartAnalysisService } from '@services/chart-analysis.service';
import { HyperliquidCacheService } from '@services/hyperliquid-cache.service';
import { HyperliquidCandleService } from '@services/hyperliquid-candle.service';
import { HyperliquidMarketService } from '@services/hyperliquid-market.service';
import { UserService } from '@services/user.service';
import type { ActiveIndicator } from '@shared/components/indicator-picker/models/indicator.model';
import { IndicatorOverlayService } from '@shared/components/indicator-picker/services/indicator-overlay.service';
import { StorageService } from '@storage/storage.service';
import { BehaviorSubject, of } from 'rxjs';
import { StrategyLibraryService } from '../../../strategies/services/strategy-library.service';
import {
  WATCHLIST_ITEM_SCHEMA_VERSION,
  type WatchlistItem,
  type WatchlistLayout,
} from '../../models/watchlist-item.model';
import { ExpressionsPaneService } from '../../services/expressions-pane.service';
import { StrategyPositionsPaneService } from '../../services/strategy-positions-pane.service';
import { StrategySignalsOverlayService } from '../../services/strategy-signals-overlay.service';
import { WatchlistSyncService } from '../../services/watchlist-sync.service';
import { WatchlistService } from '../../services/watchlist.service';
import type { BotPairBacktest } from '../../utils/bot-pair-backtest.util';
import { emptyWalletWatchlist, type ConflictField } from '../../utils/watchlist-store.util';
import { WatchlistDetailPage } from './watchlist-detail.page';

/**
 * Le chart et sa configuration rangée, quand un conflit avec le compte attend un choix (étape 5e).
 *
 * La page lit ses listes une fois, puis chaque geste les réécrit entières : le risque est qu'un
 * geste fait après « Keep the account » remette les valeurs qu'on vient d'écarter, sans un mot. Le
 * stockage est donc le vrai (`WatchlistService`), et la page est créée sans son gabarit : ce qui se
 * dessine se vérifie à l'écran, sur le canvas.
 */

const WALLET = '0xaaa';

const ema: ActiveIndicator = {
  id: 'ema-a',
  request: { name: 'ema', period: 9 },
  visible: true,
  color: '#2962FF',
};
const ema50: ActiveIndicator = { ...ema, request: { name: 'ema', period: 50 } };
const rsi: ActiveIndicator = {
  id: 'rsi-b',
  request: { name: 'rsi', period: 14 },
  visible: true,
  color: '#7E57C2',
};

class StorageStub {
  readonly store = new Map<string, unknown>();
  failOnSet = false;
  /** Retient l'écriture tant qu'elle n'est pas tenue : ce qu'on fait pendant qu'un choix s'écrit. */
  hold: Promise<void> | null = null;

  async get<T>(key: string): Promise<T | null> {
    const value = this.store.get(key);
    return value === undefined ? null : (JSON.parse(JSON.stringify(value)) as T);
  }
  async set<T>(key: string, value: T): Promise<void> {
    await this.hold;
    if (this.failOnSet) throw new Error('storage full');
    this.store.set(key, JSON.parse(JSON.stringify(value)));
  }
}

function chart(interval: WatchlistItem['interval'], layout: Partial<WatchlistLayout> = {}) {
  return {
    coin: 'xyz:BRENTOIL',
    interval,
    addedAt: 100,
    updatedAt: 100,
    schemaVersion: WATCHLIST_ITEM_SCHEMA_VERSION,
    layout: { activeIndicators: [], strategyRefs: [], expressionRefs: [], ...layout },
  } satisfies WatchlistItem;
}

/** Les écritures partent sans être attendues, comme dans l'app. */
async function settle(): Promise<void> {
  for (let i = 0; i < 10; i += 1) await new Promise((resolve) => setTimeout(resolve, 0));
}

describe('WatchlistDetailPage with a conflict waiting', () => {
  let storage: StorageStub;
  let watchlist: WatchlistService;
  let page: WatchlistDetailPage;
  /** L'intervalle et les indicateurs de chaque analyse demandée. */
  let analysed: { interval: string; indicators: unknown[] }[];
  let toasts: string[];

  /** Ouvre un chart en conflit : 4H et EMA 9 ici ; 1D, EMA 50 et un RSI déjà fusionné sur le compte. */
  async function open(fields: ConflictField[]): Promise<void> {
    await watchlist.updateWallet(WALLET, () => ({
      ...emptyWalletWatchlist(),
      entries: [
        {
          document: chart('4h', { activeIndicators: [ema, rsi] }),
          base: 2,
          pending: 'write',
          baseDocument: chart('1d', { activeIndicators: [ema50, rsi] }),
          conflict: { fields },
        },
      ],
    }));
    page = TestBed.runInInjectionContext(() => new WatchlistDetailPage());
    // Les effets du constructeur passent avant l'ouverture, comme dans l'app.
    TestBed.tick();
    await page.ngOnInit();
    analysed.length = 0;
  }
  const both: ConflictField[] = [
    { element: 'interval' },
    { element: 'indicator', id: 'ema-a', field: 'settings' },
  ];
  const stored = async () => (await watchlist.readWallet(WALLET)).entries[0];

  beforeEach(() => {
    storage = new StorageStub();
    analysed = [];

    const overlay = { reset: () => {}, clear: () => {}, render: () => {}, remove: () => {} };
    TestBed.configureTestingModule({
      providers: [
        { provide: StorageService, useValue: storage },
        {
          provide: AuthService,
          useValue: { currentAddress: signal(WALLET), ready$: new BehaviorSubject(true) },
        },
        {
          provide: StrategyLibraryService,
          useValue: {
            load: async () => [],
            importMissing: async () => [],
            getById: () => undefined,
          },
        },
        {
          provide: ActivatedRoute,
          useValue: {
            snapshot: {
              paramMap: new Map([['coin', 'xyz:BRENTOIL']]),
              queryParamMap: new Map(),
            },
          },
        },
        { provide: Router, useValue: { navigate: async () => true } },
        { provide: AppLifecycleService, useValue: { foregroundCount: signal(0) } },
        {
          provide: WatchlistSyncService,
          useValue: { chartOpened: () => {}, chartClosed: () => {} },
        },
        {
          provide: HyperliquidCacheService,
          useValue: {
            coinSnapshot: signal(null),
            failures: signal([]),
            selectCoinWithConfig: () => {},
            updateConfig: () => {},
            reloadAll: () => {},
          },
        },
        {
          provide: HyperliquidMarketService,
          useValue: {
            resolveCoin: (coin: string) => of(coin),
            resolveToProtocolName: (coin: string) => of(coin),
          },
        },
        { provide: HyperliquidCandleService, useValue: {} },
        {
          provide: ChartAnalysisService,
          useValue: {
            // Aucune bougie : la page le dit et ne dessine rien. Seule la demande compte ici.
            analyze: (request: { interval: string; indicators: unknown[] }) => {
              analysed.push({ interval: request.interval, indicators: request.indicators });
              return of({ candles: [], indicators: {}, strategies: [] });
            },
          },
        },
        // Un catalogue pas encore reçu : aucune expression à situer dans ces tests.
        { provide: BotService, useValue: { indicators: () => [], transforms: () => [] } },
        { provide: UserService, useValue: {} },
        { provide: IndicatorOverlayService, useValue: overlay },
        { provide: StrategySignalsOverlayService, useValue: overlay },
        { provide: StrategyPositionsPaneService, useValue: overlay },
        { provide: ExpressionsPaneService, useValue: overlay },
      ],
    });
    watchlist = TestBed.inject(WatchlistService);
    toasts = (TestBed.inject(ToastController) as unknown as { messages: string[] }).messages;
  });

  it('names the conflicts on the chart, which shows this device’s values', async () => {
    await open(both);

    expect(page.conflicts()).toEqual([
      'Interval: 4H here, 1D on the account',
      'Indicator: EMA 9 here, EMA 50 on the account',
    ]);
    expect(page.selectedInterval()).toBe('4h');
    expect(page.activeIndicators()).toEqual([ema, rsi]);
  });

  it('only drops the banner when this device is kept: the chart already shows it', async () => {
    await open(both);
    const before = page.fetchFn();

    page.keepSide('device');
    await settle();

    expect(page.conflicts()).toEqual([]);
    expect(page.selectedInterval()).toBe('4h');
    expect(page.fetchFn()).toBe(before);
    expect(await stored()).toMatchObject({
      document: { interval: '4h' },
      pending: 'write',
      conflict: null,
    });
  });

  it('takes the account’s values at once when they are kept, and asks for them again', async () => {
    await open(both);
    const before = page.fetchFn();

    page.keepSide('account');
    await settle();
    // Une nouvelle fonction de chargement : c'est ce qui fait recharger la mise en page.
    expect(page.fetchFn()).not.toBe(before);
    await page.fetchFn()();

    expect(page.conflicts()).toEqual([]);
    expect(page.selectedInterval()).toBe('1d');
    expect(page.activeIndicators()).toEqual([ema50, rsi]);
    expect(analysed).toEqual([{ interval: '1D', indicators: [ema50.request, rsi.request] }]);
  });

  // Le geste réécrit les listes entières : avec celles d'avant, l'EMA 9 reviendrait sans un mot.
  it('does not restore what was dropped at the next gesture', async () => {
    await open(both);
    page.keepSide('account');
    await settle();

    page.removeIndicator('rsi-b');
    await settle();

    expect((await stored()).document).toMatchObject({
      interval: '1d',
      layout: { activeIndicators: [ema50] },
    });
  });

  it('does not restore it either from a gesture made while the choice is being written', async () => {
    await open(both);
    let release!: () => void;
    storage.hold = new Promise((resolve) => (release = resolve));

    page.keepSide('account');
    page.removeIndicator('rsi-b');
    release();
    await settle();

    expect(page.activeIndicators()).toEqual([ema50, rsi]);
    expect((await stored()).document).toMatchObject({
      interval: '1d',
      layout: { activeIndicators: [ema50, rsi] },
    });
  });

  // Garder cet appareil ne relit rien : le geste fait entre-temps doit être rangé, pas perdu.
  it('stores a gesture made while keeping this device is being written', async () => {
    await open(both);
    let release!: () => void;
    storage.hold = new Promise((resolve) => (release = resolve));

    page.keepSide('device');
    page.removeIndicator('rsi-b');
    release();
    await settle();

    expect((await stored()).document.layout.activeIndicators).toEqual([ema]);
  });

  // Son backtest ne vaut qu'à son intervalle, qui n'est pas un choix fait sur ce chart.
  it('keeps the interval an open bot pair imposes, and takes the rest from the account', async () => {
    await open(both);
    page.botPair.set({ id: 'bot', name: 'Bot pair', interval: '4h' } as BotPairBacktest);

    page.keepSide('account');
    await settle();

    expect(page.selectedInterval()).toBe('4h');
    expect(page.activeIndicators()).toEqual([ema50, rsi]);
    expect((await stored()).document.interval).toBe('1d');
  });

  it('says so when the choice cannot be saved, and keeps asking', async () => {
    await open(both);
    storage.failOnSet = true;

    page.keepSide('account');
    await settle();

    expect(toasts.at(-1)).toMatch(/choice was not saved \(storage full\)/);
    expect(page.conflicts()).toHaveLength(2);
    expect(page.settlingConflict()).toBe(false);
    expect(page.selectedInterval()).toBe('4h');
  });

  it('settles a conflict by a gesture that gives the account’s value', async () => {
    await open([{ element: 'interval' }]);

    page.onIntervalChange('1d');
    await settle();

    expect(page.conflicts()).toEqual([]);
  });
});
