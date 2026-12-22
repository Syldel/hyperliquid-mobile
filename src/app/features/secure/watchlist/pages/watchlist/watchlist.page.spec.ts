import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { ModalController, ToastController } from '@ionic/angular/standalone';
import { AuthService } from '@auth/auth.service';
import { AppLifecycleService } from '@services/app-lifecycle.service';
import { Component, input, signal } from '@angular/core';
import { HyperliquidCandleService } from '@services/hyperliquid-candle.service';
import type { SyncPhase } from '@sync/sync-pass.util';
import { SyncLogModalComponent } from '@shared/components/sync-log-modal/sync-log-modal.component';
import { ChartJoinModalComponent } from '../../components/chart-join-modal/chart-join-modal.component';
import {
  WATCHLIST_ITEM_SCHEMA_VERSION,
  type WatchlistItem,
} from '../../models/watchlist-item.model';
import type { ChartJoinPlan } from '../../utils/chart-sync.util';
import { emptyWalletWatchlist, type WalletWatchlist } from '../../utils/watchlist-store.util';
import { WatchlistSyncService } from '../../services/watchlist-sync.service';
import { WatchlistService } from '../../services/watchlist.service';
import { WatchlistCardComponent } from '../../components/watchlist-card/watchlist-card.component';
import { FORCED_REFRESH_COOLDOWN_MS } from '../../utils/forced-refresh.util';
import { WatchlistPage } from './watchlist.page';

/**
 * La page est testée pour un seul point : ce qu'elle annonce quand l'écriture
 * n'a pas eu lieu.
 *
 * `persist` sortait jadis en silence faute de wallet, et « BTC added to
 * watchlist » s'affichait quand même — sur un ajout qui n'existait nulle part.
 * Maintenant qu'elle lève, ne rien attraper ferait pire : une promesse
 * rejetée, un geste sans effet, et toujours aucun message.
 */
describe('WatchlistPage when the watchlist refuses to write', () => {
  let page: WatchlistPage;
  let toastCtrl: { messages: string[] };
  let writeFails: boolean;

  beforeEach(() => {
    writeFails = false;

    TestBed.configureTestingModule({
      providers: [
        {
          provide: WatchlistService,
          useValue: {
            items: signal([]),
            watchlist: signal(null),
            getByCoin: (coin: string) => ({ coin, interval: '1h', addedAt: 1 }),
            add: async () => {
              if (writeFails) throw new Error('no wallet');
            },
            remove: async () => {
              if (writeFails) throw new Error('no wallet');
            },
            update: async () => {
              if (writeFails) throw new Error('no wallet');
            },
            load: async () => [],
          },
        },
        { provide: AppLifecycleService, useValue: { foregroundCount: signal(0) } },
        { provide: HyperliquidCandleService, useValue: { invalidate: () => {} } },
        { provide: Router, useValue: { navigate: () => Promise.resolve(true) } },
        {
          provide: WatchlistSyncService,
          useValue: {
            refresh: async () => undefined,
            phase: signal({ kind: 'idle' }),
            problems: signal(new Map()),
            missing: signal([]),
          },
        },
        { provide: AuthService, useValue: { isLoggedIn: signal(true) } },
      ],
    });

    toastCtrl = TestBed.inject(ToastController) as unknown as typeof toastCtrl;
    toastCtrl.messages.length = 0;

    page = TestBed.runInInjectionContext(() => new WatchlistPage());
  });

  it('says so when a pair cannot be removed', async () => {
    writeFails = true;

    await page.onRemove('BTC');

    expect(toastCtrl.messages.at(-1)).toMatch(/nothing was written/i);
  });

  // Le cas qui a motivé le test : le succès s'annonçait avant d'être acquis.
  it('never announces a removal that did not happen', async () => {
    writeFails = true;

    await page.onRemove('BTC');

    expect(toastCtrl.messages.some((message) => /removed/i.test(message))).toBe(false);
  });

  it('says so when a change cannot be saved', async () => {
    writeFails = true;

    await page.onItemUpdated({ coin: 'BTC', interval: '4h' });

    expect(toastCtrl.messages.at(-1)).toMatch(/not saved/i);
  });

  // Le chemin normal ne doit pas se mettre à crier pour autant.
  it('still announces a removal that went through', async () => {
    await page.onRemove('BTC');

    expect(toastCtrl.messages.at(-1)).toMatch(/removed/i);
  });

  it('stays quiet when a change goes through', async () => {
    await page.onItemUpdated({ coin: 'BTC', interval: '4h' });

    expect(toastCtrl.messages).toEqual([]);
  });
});

/**
 * Étape 5d : la synchronisation suit en tâche de fond, et la page montre ce qui est rangé — un
 * appareil neuf voit arriver ses charts sans rien recharger.
 */
describe('WatchlistPage and the sync with the account', () => {
  let page: WatchlistPage;
  let order: string[];
  const items = signal<{ coin: string }[]>([]);

  beforeEach(() => {
    order = [];
    items.set([]);
    TestBed.configureTestingModule({
      providers: [
        {
          provide: WatchlistService,
          useValue: {
            items,
            watchlist: signal(null),
            load: async () => {
              order.push('load');
              return items();
            },
          },
        },
        {
          provide: WatchlistSyncService,
          useValue: {
            refresh: async () => {
              order.push('refresh');
            },
            phase: signal({ kind: 'idle' }),
            problems: signal(new Map()),
            missing: signal([]),
          },
        },
        { provide: AuthService, useValue: { isLoggedIn: signal(true) } },
        { provide: AppLifecycleService, useValue: { foregroundCount: signal(0) } },
        { provide: HyperliquidCandleService, useValue: { invalidate: () => {} } },
        { provide: Router, useValue: { navigate: () => Promise.resolve(true) } },
      ],
    });
    page = TestBed.runInInjectionContext(() => new WatchlistPage());
  });

  it('reads the account on a pull to refresh, then what is stored here', async () => {
    await page.refreshFn()();

    expect(order).toEqual(['refresh', 'load']);
  });

  it('shows the charts a pass brought, without loading again', () => {
    items.set([{ coin: 'BTC' }]);

    expect(page.items()).toEqual([{ coin: 'BTC' }]);
  });
});

/**
 * Étape 5e : la ligne d'état n'apparaît que lorsqu'il faut agir (décidé le 2026-12-21), et son geste
 * mène là où l'action se fait.
 */
describe('WatchlistPage and what it says of the sync', () => {
  const SERVICE = 'http://localhost:3010';
  const chart = (coin: string, interval: WatchlistItem['interval']): WatchlistItem => ({
    coin,
    interval,
    addedAt: 1,
    updatedAt: 1,
    schemaVersion: WATCHLIST_ITEM_SCHEMA_VERSION,
    layout: { activeIndicators: [], strategyRefs: [], expressionRefs: [] },
  });
  const joined = (...coins: [string, 'none' | 'write'][]): WalletWatchlist => ({
    ...emptyWalletWatchlist(),
    account: { serviceUrl: SERVICE, joinedAt: 1, lastSyncedAt: 1 },
    entries: coins.map(([coin, pending]) => ({
      document: chart(coin, pending === 'write' ? '4h' : '1h'),
      base: 2,
      pending,
      baseDocument: chart(coin, '1h'),
      conflict: null,
    })),
  });

  let page: WatchlistPage;
  let watchlist: ReturnType<typeof signal<WalletWatchlist | null>>;
  let phase: ReturnType<typeof signal<SyncPhase<ChartJoinPlan>>>;
  let loggedIn: ReturnType<typeof signal<boolean>>;
  let calls: string[];
  let created: { component: unknown; componentProps?: Record<string, () => unknown> }[];
  let dismissal: { data: unknown; role: string };

  beforeEach(() => {
    watchlist = signal<WalletWatchlist | null>(joined(['BTC', 'none']));
    phase = signal<SyncPhase<ChartJoinPlan>>({ kind: 'idle' });
    loggedIn = signal(true);
    calls = [];
    created = [];
    dismissal = { data: undefined, role: 'cancel' };
    TestBed.configureTestingModule({
      providers: [
        {
          provide: WatchlistService,
          useValue: {
            items: signal([]),
            watchlist,
            load: async () => [],
            markJournalRead: async () => {
              calls.push('journal read');
            },
          },
        },
        {
          provide: WatchlistSyncService,
          useValue: {
            phase,
            problems: signal(new Map()),
            missing: signal([]),
            refresh: async () => {
              calls.push('refresh');
            },
            confirmJoin: async (choices: ReadonlyMap<string, string>) => {
              calls.push(`join ${JSON.stringify([...choices])}`);
            },
          },
        },
        { provide: AuthService, useValue: { isLoggedIn: loggedIn } },
        { provide: AppLifecycleService, useValue: { foregroundCount: signal(0) } },
        { provide: HyperliquidCandleService, useValue: { invalidate: () => {} } },
        {
          provide: Router,
          useValue: {
            navigate: async (commands: string[]) => {
              calls.push(`navigate ${commands.join(' ')}`);
              return true;
            },
          },
        },
        {
          provide: ModalController,
          useValue: {
            create: async (options: (typeof created)[number]) => {
              created.push(options);
              return { present: async () => {}, onDidDismiss: async () => dismissal };
            },
          },
        },
      ],
    });
    page = TestBed.runInInjectionContext(() => new WatchlistPage());
  });

  // Le cas courant : un appareil sans session, des charts pas encore envoyés. Rien ne s'affiche
  // au-dessus des cartes ; l'icône le dit, et la carte.
  it('shows no line for charts only waiting for a session, but marks them and the icon', () => {
    loggedIn.set(false);
    watchlist.set(joined(['BTC', 'write'], ['ETH', 'none']));

    expect(page.syncView()?.line).toBeNull();
    expect(page.syncIcon()).toBe('cloud-upload-outline');
    expect(page.marks()).toEqual(new Map([['BTC', 'not-sent']]));
  });

  it('says nothing before the watchlist is read', () => {
    watchlist.set(null);

    expect(page.syncView()).toBeNull();
    expect(page.syncIcon()).toBeNull();
  });

  it('shows the line on a failure, and retries from it', async () => {
    phase.set({ kind: 'failed', message: 'The user service did not answer.' });

    const line = page.syncView()?.line;
    expect(line?.text).toBe('Sync failed: The user service did not answer.');
    expect(page.actionLabel(line!.action)).toBe('Retry');

    await page.runSyncAction(line!.action);
    expect(calls).toEqual(['refresh']);
  });

  it('opens the chart where a conflict waits', async () => {
    await page.runSyncAction({ kind: 'open-chart', coin: 'xyz:BRENTOIL' });

    expect(calls).toEqual(['navigate /secure/watchlist/detail xyz:BRENTOIL']);
  });

  it('joins with the choices made, and not when put off', async () => {
    const plan: ChartJoinPlan = {
      local: [
        { coin: 'BTC', outcome: 'differs', here: chart('BTC', '4h'), account: chart('BTC', '1d') },
      ],
      fromAccount: [],
    };
    phase.set({ kind: 'join-needed', plan });

    await page.runSyncAction({ kind: 'review-join' });
    expect(created[0].component).toBe(ChartJoinModalComponent);
    expect(created[0].componentProps?.['plan']()).toBe(plan);
    expect(calls).toEqual([]);

    dismissal = { data: new Map([['BTC', 'device']]), role: 'confirm' };
    await page.runSyncAction({ kind: 'review-join' });
    expect(calls).toEqual(['join [["BTC","device"]]']);
  });

  it('opens the log with what the icon sums up, and marks it read', async () => {
    await page.openSyncLog();

    expect(created[0].component).toBe(SyncLogModalComponent);
    expect(created[0].componentProps?.['collection']()).toBe('watchlist');
    expect(created[0].componentProps?.['summary']()).toBe(page.syncView()?.summary);
    expect(calls).toEqual(['journal read']);
  });
});

/** La carte réduite à ce que la page lui passe : la vraie dessine sur un canvas, que jsdom n'a pas. */
@Component({ selector: 'app-watchlist-card', standalone: true, template: '{{ refreshes() }}' })
class CardStub {
  readonly item = input<unknown>();
  readonly mark = input<unknown>();
  readonly refreshes = input<number>();
}

/**
 * Tirer la liste relit les cours. Jusqu'au 2026-12-22, le geste ne relisait que le compte : les cartes gardaient
 * leurs prix, et rien ne le disait.
 */
describe('WatchlistPage and the prices on a pull to refresh', () => {
  const NOW = 1_800_000_000_000;
  const chart = (coin: string, interval: WatchlistItem['interval']): WatchlistItem => ({
    coin,
    interval,
    addedAt: 1,
    updatedAt: 1,
    schemaVersion: WATCHLIST_ITEM_SCHEMA_VERSION,
    layout: { activeIndicators: [], strategyRefs: [], expressionRefs: [] },
  });
  const items = signal<WatchlistItem[]>([]);
  let dropped: string[];
  let toasts: { messages: string[] };
  let accountRead: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'], now: NOW });
    items.set([chart('BTC', '4h'), chart('xyz:BRENTOIL', '5m')]);
    dropped = [];
    accountRead = vi.fn(async () => undefined);
    TestBed.configureTestingModule({
      providers: [
        {
          provide: WatchlistService,
          useValue: { items, watchlist: signal(null), load: async () => items() },
        },
        {
          provide: WatchlistSyncService,
          useValue: {
            refresh: accountRead,
            phase: signal({ kind: 'idle' }),
            problems: signal(new Map()),
            missing: signal([]),
          },
        },
        {
          provide: HyperliquidCandleService,
          useValue: {
            invalidate: (coin: string, interval: string) => dropped.push(`${coin} ${interval}`),
          },
        },
        { provide: AuthService, useValue: { isLoggedIn: signal(true) } },
        { provide: AppLifecycleService, useValue: { foregroundCount: signal(0) } },
        { provide: Router, useValue: { navigate: () => Promise.resolve(true) } },
      ],
    });
    TestBed.overrideComponent(WatchlistPage, {
      remove: { imports: [WatchlistCardComponent] },
      add: { imports: [CardStub] },
    });
    toasts = TestBed.inject(ToastController) as unknown as typeof toasts;
    toasts.messages.length = 0;
  });

  afterEach(() => vi.useRealTimers());

  const create = async () => {
    const fixture = TestBed.createComponent(WatchlistPage);
    await fixture.whenStable();
    fixture.detectChanges();
    return {
      pull: async () => {
        await fixture.componentInstance.refreshFn()();
        fixture.detectChanges();
      },
      /** Ce que chaque carte a reçu : elle relit quand ce nombre change. */
      cards: () =>
        [...(fixture.nativeElement as HTMLElement).querySelectorAll('app-watchlist-card')].map(
          (card) => card.textContent,
        ),
    };
  };

  // Un cache servi ne rafraîchirait rien : sur une carte 4h, il vit une heure.
  it('drops the cached candles of every card, then tells each of them to read again', async () => {
    const { pull, cards } = await create();
    expect(cards()).toEqual(['0', '0']);

    await pull();

    expect(dropped).toEqual(['BTC 4h', 'xyz:BRENTOIL 5m']);
    expect(cards()).toEqual(['1', '1']);
    expect(toasts.messages).toEqual([]);
  });

  it('reads the prices without waiting for the account', async () => {
    let answer = (): void => undefined;
    accountRead.mockReturnValue(new Promise<void>((resolve) => (answer = resolve)));
    const { pull } = await create();

    const pulling = pull();
    expect(dropped).toHaveLength(2);

    answer();
    await pulling;
  });

  it('holds back a second pull made too soon, says so, and still reads the account', async () => {
    const { pull, cards } = await create();
    await pull();

    vi.setSystemTime(NOW + 4_000);
    await pull();

    expect(dropped).toHaveLength(2);
    expect(cards()).toEqual(['1', '1']);
    expect(toasts.messages).toEqual(['Prices were just requested. Pull again in 6 s.']);
    expect(accountRead).toHaveBeenCalledTimes(2);
  });

  it('reads again once the cooldown has passed', async () => {
    const { pull, cards } = await create();
    await pull();

    vi.setSystemTime(NOW + FORCED_REFRESH_COOLDOWN_MS);
    await pull();

    expect(cards()).toEqual(['2', '2']);
    expect(toasts.messages).toEqual([]);
  });

  it('waits longer for a long list', async () => {
    items.set(Array.from({ length: 10 }, (_, i) => chart(`C${i}`, '1h')));
    const { pull, cards } = await create();
    await pull();

    vi.setSystemTime(NOW + FORCED_REFRESH_COOLDOWN_MS);
    await pull();

    expect(cards()[0]).toBe('1');
    expect(toasts.messages).toEqual(['Prices were just requested. Pull again in 12 s.']);
  });
});
