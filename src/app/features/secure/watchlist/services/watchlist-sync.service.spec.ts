import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { AuthService } from '@auth/auth.service';
import { AppLifecycleService } from '@services/app-lifecycle.service';
import { ConfigService } from '@services/config.service';
import { StorageService } from '@storage/storage.service';
import { MAX_CHART_LAYOUTS } from '@syldel/trading-shared-types';
import type { ActiveIndicator } from '@shared/components/indicator-picker/models/indicator.model';
import { BehaviorSubject } from 'rxjs';
import { FakeChartLayoutApi } from '../../../../shared/testing/fake-chart-layout-api';
import { StrategyLibrarySyncService } from '../../strategies/services/strategy-library-sync.service';
import { StrategyLibraryService } from '../../strategies/services/strategy-library.service';
import {
  WATCHLIST_ITEM_SCHEMA_VERSION,
  type WatchlistItem,
  type WatchlistLayout,
} from '../models/watchlist-item.model';
import { emptyWalletWatchlist, type WatchlistEntry } from '../utils/watchlist-store.util';
import { ChartLayoutApiService } from './chart-layout-api.service';
import { WatchlistSyncService } from './watchlist-sync.service';
import { WatchlistService } from './watchlist.service';

/**
 * La synchronisation des charts de bout en bout, contre un compte qui répond comme
 * `nest-mongo-user` (`FakeChartLayoutApi`, copié du serveur). Les règles chart par chart sont
 * éprouvées dans `chart-sync.util.spec.ts`, le passage dans `collection-sync.spec.ts` ; ici, quand
 * ça part, ce qui part, et qu'un chart ouvert ne perd rien.
 */

class StorageStub {
  readonly store = new Map<string, unknown>();
  async get<T>(key: string): Promise<T | null> {
    const value = this.store.get(key);
    return value === undefined ? null : (JSON.parse(JSON.stringify(value)) as T);
  }
  async set<T>(key: string, value: T): Promise<void> {
    this.store.set(key, JSON.parse(JSON.stringify(value)));
  }
}

const WALLET = '0xaaa';
const SERVICE = 'http://localhost:3010';

const ema: ActiveIndicator = {
  id: 'ema-a',
  request: { name: 'ema', period: 21 },
  visible: true,
  color: '#2962FF',
};
const rsi: ActiveIndicator = {
  id: 'rsi-b',
  request: { name: 'rsi', period: 14 },
  visible: true,
  color: '#7E57C2',
};

function chart(
  coin: string,
  layout: Partial<WatchlistLayout> = {},
  interval = '1h',
): WatchlistItem {
  return {
    coin,
    interval: interval as WatchlistItem['interval'],
    addedAt: 100,
    updatedAt: 100,
    schemaVersion: WATCHLIST_ITEM_SCHEMA_VERSION,
    layout: { activeIndicators: [], strategyRefs: [], expressionRefs: [], ...layout },
  };
}

/** Plusieurs tours de la boucle : les passages partent sans être attendus, comme dans l'app. */
async function settle(): Promise<void> {
  for (let i = 0; i < 20; i += 1) await new Promise((resolve) => setTimeout(resolve, 0));
}

describe('WatchlistSyncService', () => {
  let api: FakeChartLayoutApi;
  let watchlist: WatchlistService;
  let sync: WatchlistSyncService;
  let loggedIn: ReturnType<typeof signal<boolean>>;
  let foregroundCount: ReturnType<typeof signal<number>>;
  /** Ce qui part, dans l'ordre : la lecture des stratégies, puis chaque requête des charts. */
  let order: string[];
  const strategyNames = new Map<string, string>();

  beforeEach(() => {
    api = new FakeChartLayoutApi();
    loggedIn = signal(false);
    foregroundCount = signal(0);
    order = [];
    strategyNames.clear();
    api.beforeAnswer = (call) => {
      order.push(`${call.method}${call.coin ? ` ${call.coin}` : ''}`);
    };

    TestBed.configureTestingModule({
      providers: [
        { provide: StorageService, useValue: new StorageStub() },
        {
          provide: AuthService,
          useValue: {
            currentAddress: signal(WALLET),
            isLoggedIn: loggedIn,
            ready$: new BehaviorSubject(true),
          },
        },
        { provide: ConfigService, useValue: { userServiceUrl: SERVICE } },
        { provide: ChartLayoutApiService, useValue: api },
        { provide: AppLifecycleService, useValue: { foregroundCount, isActive: signal(true) } },
        {
          provide: StrategyLibrarySyncService,
          useValue: {
            sync: async () => {
              order.push('strategies');
            },
          },
        },
        {
          provide: StrategyLibraryService,
          useValue: {
            load: async () => [],
            importMissing: async () => [],
            getById: (id: string) => {
              const name = strategyNames.get(id);
              return name === undefined ? undefined : { id, name };
            },
          },
        },
      ],
    });
    watchlist = TestBed.inject(WatchlistService);
    sync = TestBed.inject(WatchlistSyncService);
    TestBed.tick();
  });

  /** Une watchlist qui a déjà rejoint le compte, et ce que le compte range d'elle. */
  async function joinedWith(...entries: WatchlistEntry[]): Promise<void> {
    await watchlist.updateWallet(WALLET, () => ({
      ...emptyWalletWatchlist(),
      entries,
      account: { serviceUrl: SERVICE, joinedAt: 1, lastSyncedAt: null },
    }));
    for (const entry of entries) {
      if (entry.base > 0) api.writeElsewhere(entry.document);
    }
    await watchlist.load();
  }

  const at = (document: WatchlistItem, base: number): WatchlistEntry => ({
    document,
    base,
    pending: 'none',
    baseDocument: document,
    conflict: null,
  });
  const stored = async () => (await watchlist.readWallet(WALLET)).entries;
  const signIn = async () => {
    loggedIn.set(true);
    TestBed.tick();
    await settle();
  };

  describe('when a session arrives', () => {
    it('reads the strategies, then the charts', async () => {
      await joinedWith(at(chart('BTC'), 1));

      await signIn();

      expect(order).toEqual(['strategies', 'GET']);
    });

    // Décidé le 2026-12-21 : envoyer ce que le compte n'a pas ne perd rien, et ne se demande pas.
    it('joins on its own and sends the charts of this device the account does not hold', async () => {
      await watchlist.add('BTC');

      await signIn();

      expect(order).toEqual(['strategies', 'GET', 'PUT BTC']);
      expect(api.records.map((record) => [record.coin, record.version])).toEqual([['BTC', 1]]);
      expect((await watchlist.readWallet(WALLET)).account?.serviceUrl).toBe(SERVICE);
      expect(sync.phase()).toMatchObject({ kind: 'synced' });
    });

    it('waits for a choice when a pair differs on the account, then keeps the one chosen', async () => {
      await watchlist.add('BTC', '4h');
      api.writeElsewhere(chart('BTC', {}, '1d'));

      await signIn();

      expect(order).toEqual(['strategies', 'GET']);
      expect(sync.phase()).toMatchObject({ kind: 'join-needed' });

      await sync.confirmJoin(new Map([['BTC', 'device']]));
      await settle();

      expect(api.records[0]).toMatchObject({ coin: 'BTC', interval: '4h', version: 2 });
    });

    it('sends nothing without a session', async () => {
      await watchlist.add('BTC');
      await sync.refresh();
      await settle();

      expect(order).toEqual([]);
    });
  });

  describe('a gesture', () => {
    beforeEach(async () => {
      await joinedWith(at(chart('BTC'), 1));
      await signIn();
      order.length = 0;
    });

    it('made on the watchlist page is sent at once, without reading', async () => {
      await watchlist.add('ETH');
      await settle();
      await watchlist.remove('BTC');
      await settle();

      expect(order).toEqual(['PUT ETH', 'DELETE BTC']);
      expect(sync.phase()).toMatchObject({ kind: 'sent' });
    });

    it('made in an open chart waits for its exit, and every gesture of the visit leaves in one go', async () => {
      sync.chartOpened('BTC');
      await watchlist.update('BTC', { interval: '4h' });
      await watchlist.update('BTC', { activeIndicators: [ema] });
      await settle();

      expect(order).toEqual([]);

      sync.chartClosed('BTC');
      await settle();

      expect(order).toEqual(['PUT BTC']);
      expect(api.records[0]).toMatchObject({ interval: '4h', version: 2 });
      expect(api.records[0].layout.activeIndicators).toEqual([ema]);
    });

    it('is not sent when a chart closes without one', async () => {
      sync.chartOpened('BTC');
      sync.chartClosed('BTC');
      await settle();

      expect(order).toEqual([]);
    });
  });

  /**
   * Le même intervalle changé ici sans session, et sur un autre appareil : le compte refuse l'envoi,
   * et le chart attend. On tranche depuis le chart ouvert, là où est le bandeau ; rien ne part avant
   * sa sortie.
   */
  describe('a conflict', () => {
    it.each([
      ['device', '4h'],
      ['account', '1d'],
    ] as const)(
      'holds the chart back until the choice (%s), then sends it at its exit',
      async (side, interval) => {
        await joinedWith(at(chart('BTC'), 1));
        await watchlist.update('BTC', { interval: '4h', activeIndicators: [ema] });
        api.writeElsewhere(chart('BTC', {}, '1d'));
        await signIn();
        expect((await stored())[0].conflict).toEqual({ fields: [{ element: 'interval' }] });

        order.length = 0;
        await sync.refresh();
        expect(order).toEqual(['strategies', 'GET']);

        order.length = 0;
        sync.chartOpened('BTC');
        await watchlist.resolveConflict('BTC', side);
        await settle();
        expect(order).toEqual([]);

        sync.chartClosed('BTC');
        await settle();
        expect(order).toEqual(['PUT BTC']);
        expect(api.records[0]).toMatchObject({ interval, version: 3 });
        expect(api.records[0].layout.activeIndicators).toEqual([ema]);
        expect((await stored())[0]).toMatchObject({ pending: 'none', conflict: null });
      },
    );
  });

  describe('the return to the foreground', () => {
    beforeEach(async () => {
      await joinedWith(at(chart('BTC'), 1));
      await signIn();
      order.length = 0;
    });

    it('reads the strategies, then the charts', async () => {
      foregroundCount.set(1);
      TestBed.tick();
      await settle();

      expect(order).toEqual(['strategies', 'GET']);
    });

    it('reads nothing while a chart is open, and reads at its exit instead of sending', async () => {
      sync.chartOpened('BTC');
      foregroundCount.set(1);
      TestBed.tick();
      await settle();

      expect(order).toEqual([]);

      sync.chartClosed('BTC');
      await settle();

      expect(order).toEqual(['strategies', 'GET']);
    });

    // La pile d'Ionic peut garder un chart caché sous un autre : la lecture attend le dernier.
    it('waits for the last open chart to close', async () => {
      sync.chartOpened('BTC');
      sync.chartOpened('ETH');
      sync.chartOpened('ETH');
      foregroundCount.set(1);
      TestBed.tick();

      sync.chartClosed('ETH');
      sync.chartClosed('BTC');
      await settle();
      expect(order).toEqual([]);

      sync.chartClosed('ETH');
      await settle();
      expect(order).toEqual(['strategies', 'GET']);
    });
  });

  describe('a chart open while a pass runs', () => {
    // Le cas qui l'a fait décider : le RSI arrivé du PC aurait été effacé au geste suivant, à la
    // nouvelle version du compte, donc sans conflit ni fusion.
    it('keeps what its page read, then loses nothing of either device once closed', async () => {
      await joinedWith(at(chart('BTC', { activeIndicators: [ema] }), 1), at(chart('ETH'), 1));
      api.writeElsewhere(chart('BTC', { activeIndicators: [ema, rsi] }));
      api.writeElsewhere(chart('ETH', {}, '1d'));
      api.beforeAnswer = (call) => {
        order.push(call.method);
        // La page s'ouvre pendant que le compte répond à la lecture.
        if (call.method === 'GET') sync.chartOpened('BTC');
      };

      await signIn();

      const whileOpen = await stored();
      expect(whileOpen.map((entry) => [entry.document.coin, entry.base])).toEqual([
        ['BTC', 1],
        ['ETH', 2],
      ]);
      expect(whileOpen[0].document.layout.activeIndicators).toEqual([ema]);

      // La page réécrit la liste qu'elle a lue, l'EMA masquée.
      await watchlist.update('BTC', { activeIndicators: [{ ...ema, visible: false }] });
      sync.chartClosed('BTC');
      await settle();

      expect(api.records[0].layout.activeIndicators).toEqual([{ ...ema, visible: false }, rsi]);
      expect((await stored())[0]).toMatchObject({ base: 3, pending: 'none' });
    });
  });

  describe('what the journal and the account say', () => {
    // Remis à 5d par 5b : le journal d'une fusion nomme une stratégie par son nom.
    it('names an attached strategy by its name in the journal of a merge', async () => {
      strategyNames.set('st_a', 'HMA 9x21');
      const base = chart('BTC', { strategyRefs: [{ strategyId: 'st_a', visible: true }] });
      await joinedWith(at(base, 1));
      api.writeElsewhere(chart('BTC', { strategyRefs: [{ strategyId: 'st_a', visible: false }] }));
      sync.chartOpened('BTC');
      await watchlist.update('BTC', { strategyRefs: [] });
      sync.chartClosed('BTC');

      await signIn();

      const journal = (await watchlist.readWallet(WALLET)).journal;
      expect(journal.find((event) => event.kind === 'merged')?.detail).toBe(
        'strategy “HMA 9x21” removed here but changed on another device: kept',
      );
    });

    it('names a chart the account refuses because it is full, and keeps it waiting', async () => {
      await joinedWith();
      for (let i = 0; i < MAX_CHART_LAYOUTS; i += 1) {
        api.records.push({
          ...chart(`C${i}`),
          version: 2,
          storedAt: '2026-12-01T00:00:00.000Z',
          deletedAt: '2026-12-01T00:00:00.000Z',
        });
      }
      await signIn();

      await watchlist.add('ETH');
      await settle();

      expect(sync.problems().get('ETH')).toBe(
        `The account already holds ${MAX_CHART_LAYOUTS} charts, removal traces included: the limit.`,
      );
      expect((await stored()).find((entry) => entry.document.coin === 'ETH')?.pending).toBe(
        'write',
      );
    });
  });
});
