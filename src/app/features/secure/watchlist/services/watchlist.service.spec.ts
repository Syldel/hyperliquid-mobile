import { TestBed } from '@angular/core/testing';
import { AuthService } from '@auth/auth.service';
import { StorageService } from '@storage/storage.service';
import { BehaviorSubject } from 'rxjs';
import { StrategyLibraryService } from '../../strategies/services/strategy-library.service';
import type { ActiveIndicator } from '@shared/components/indicator-picker/models/indicator.model';
import {
  WATCHLIST_ITEM_SCHEMA_VERSION,
  type WatchlistItemV0,
} from '../models/watchlist-item.model';
import { WALLET_WATCHLIST_FORMAT, type WalletWatchlist } from '../utils/watchlist-store.util';
import { WatchlistService } from './watchlist.service';

/**
 * Même patron de stockage que `StrategyLibraryService`, et donc les mêmes
 * pièges : un `Record<address, T[]>` dans un seul enregistrement Preferences.
 *
 * Ce que ces tests fixent, c'est qu'une écriture qui n'a pas lieu se dise. La
 * watchlist ne porte pas de règles de trading, mais elle porte les stratégies
 * attachées à un chart : la perdre en silence, c'est rouvrir l'app devant un
 * chart qu'on croyait configuré.
 */
class StorageStub {
  readonly store = new Map<string, unknown>();
  failOnSet = false;

  /**
   * Une copie à chaque lecture, comme `StorageService`, qui range du JSON et le relit. Rendre
   * l'objet rangé lui-même faisait voir à une écriture celle qui la précédait de peu : le test de
   * deux gestes simultanés passait même sans la file d'écriture (mesuré par mutation le 2026-12-15).
   */
  async get<T>(key: string): Promise<T | null> {
    const value = this.store.get(key);
    return value === undefined ? null : (JSON.parse(JSON.stringify(value)) as T);
  }

  async set<T>(key: string, value: T): Promise<void> {
    if (this.failOnSet) throw new Error('storage full');
    this.store.set(key, JSON.parse(JSON.stringify(value)));
  }
}

const WALLET_A = '0xaaa';

/** Un chart au format courant, tel qu'un passage le rapporte du compte. */
const chart = (coin: string) => ({
  coin,
  interval: '1h' as const,
  addedAt: 1,
  updatedAt: 1,
  schemaVersion: WATCHLIST_ITEM_SCHEMA_VERSION,
  layout: { activeIndicators: [], strategyRefs: [], expressionRefs: [] },
});

describe('WatchlistService', () => {
  let service: WatchlistService;
  let storage: StorageStub;
  let address: string | null;
  let ready$: BehaviorSubject<boolean>;

  beforeEach(() => {
    storage = new StorageStub();
    address = WALLET_A;
    ready$ = new BehaviorSubject(true);

    TestBed.configureTestingModule({
      providers: [
        WatchlistService,
        { provide: StorageService, useValue: storage },
        { provide: AuthService, useValue: { currentAddress: () => address, ready$ } },
        // La migration n'est pas le sujet ici : elle ne se déclenche que sur
        // un élément portant encore une copie complète de sa stratégie.
        {
          provide: StrategyLibraryService,
          useValue: { load: async () => [], importMissing: async () => [] },
        },
      ],
    });

    service = TestBed.inject(WatchlistService);
  });

  it('adds a pair and reloads it', async () => {
    await service.add('BTC', '1h');

    expect(service.items().map((i) => i.coin)).toEqual(['BTC']);
    expect((await service.load()).map((i) => i.coin)).toEqual(['BTC']);
  });

  /**
   * `currentAddress()` vaut `null` tant que `restoreSession` n'a pas rendu la
   * main. Répondre « aucune paire » à ce moment-là est un mensonge qui
   * ressemble à une réponse : la watchlist paraissait vide le temps d'un
   * battement, juste après une reprise de session.
   */
  it('waits for the session to be restored before answering', async () => {
    await service.add('BTC', '1h');

    ready$.next(false);
    address = null;

    let answered = false;
    const pending = service.load().then((items) => {
      answered = true;
      return items;
    });

    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(answered).toBe(false);

    address = WALLET_A;
    ready$.next(true);

    expect((await pending).map((i) => i.coin)).toEqual(['BTC']);
  });

  // Session restaurée et toujours pas de wallet : il n'y a pas de watchlist à
  // montrer — surtout pas celle du wallet précédent.
  it('drops the pairs of the previous wallet when none is selected', async () => {
    await service.add('BTC', '1h');
    expect(service.items()).toHaveLength(1);

    address = null;

    expect(await service.load()).toEqual([]);
    expect(service.items()).toEqual([]);
  });

  it('refuses to write when no wallet is selected, rather than pretending', async () => {
    address = null;

    await expect(service.add('BTC', '1h')).rejects.toThrow(/wallet/i);
    expect(storage.store.size).toBe(0);
  });

  /**
   * La liste en mémoire ne doit pas annoncer un changement que le stockage n'a
   * pas pris : c'est elle que le chart relit pour savoir ce qui lui est
   * attaché.
   */
  it('does not report in memory a change it could not persist', async () => {
    await service.add('BTC', '1h');
    storage.failOnSet = true;

    await expect(service.add('ETH', '1h')).rejects.toThrow();

    expect(service.items().map((i) => i.coin)).toEqual(['BTC']);
  });

  it('keeps a strategy attached to the right pair when updating', async () => {
    await service.add('BTC', '1h');
    await service.add('ETH', '1h');

    await service.update('ETH', { strategyRefs: [{ strategyId: 'st_1', visible: true }] });

    expect(service.getByCoin('BTC')?.layout.strategyRefs).toEqual([]);
    expect(service.getByCoin('ETH')?.layout.strategyRefs).toEqual([
      { strategyId: 'st_1', visible: true },
    ]);
  });

  it('leaves other wallets untouched when persisting', async () => {
    await service.add('BTC', '1h');

    address = '0xbbb';
    await service.load();
    await service.add('SOL', '1h');

    address = WALLET_A;
    expect((await service.load()).map((i) => i.coin)).toEqual(['BTC']);
  });
});

/**
 * Ce que le premier bloc ne fixe pas : la normalisation d'un nom, le doublon,
 * la suppression, et surtout l'**ordre** de la reprise des anciens charts.
 */
describe('WatchlistService — names, removal and legacy charts', () => {
  let service: WatchlistService;
  let storage: StorageStub;
  let order: string[];

  const item = (coin: string, extra: Partial<WatchlistItemV0> = {}): WatchlistItemV0 => ({
    coin,
    interval: '1h',
    addedAt: 1,
    ...extra,
  });

  beforeEach(() => {
    storage = new StorageStub();
    order = [];
    const set = storage.set.bind(storage);
    storage.set = async (key, value) => {
      order.push('storage.set');
      return set(key, value);
    };

    TestBed.configureTestingModule({
      providers: [
        WatchlistService,
        { provide: StorageService, useValue: storage },
        {
          provide: AuthService,
          useValue: { currentAddress: () => WALLET_A, ready$: new BehaviorSubject(true) },
        },
        {
          provide: StrategyLibraryService,
          useValue: {
            load: async () => [],
            importMissing: async (docs: { id: string }[]) => {
              order.push(`library.importMissing(${docs.map((d) => d.id)})`);
              return [];
            },
          },
        },
      ],
    });
    service = TestBed.inject(WatchlistService);
  });

  it('trims the name, so " BTC " and "BTC" are the same pair', async () => {
    await service.add(' BTC ');
    await service.add('BTC');

    expect(service.items().map((i) => i.coin)).toEqual(['BTC']);
  });

  it('defaults to the 1h interval', async () => {
    await service.add('BTC');

    expect(service.getByCoin('BTC')?.interval).toBe('1h');
  });

  it('does not add a pair twice, keeps the first interval and does not rewrite the storage', async () => {
    await service.add('BTC', '1h');
    order.length = 0;

    await service.add('BTC', '4h');

    expect(service.getByCoin('BTC')?.interval).toBe('1h');
    expect(order).toEqual([]);
  });

  it('keeps a HIP-3 market name whole', async () => {
    await service.add('xyz:BRENTOIL');

    expect(service.getByCoin('xyz:BRENTOIL')).toBeDefined();
  });

  it('removes only the named pair, in memory and in the storage', async () => {
    await service.add('BTC');
    await service.add('ETH');

    await service.remove('BTC');

    expect(service.items().map((i) => i.coin)).toEqual(['ETH']);
    const stored = storage.store.get('watchlist_items') as Record<string, WalletWatchlist>;
    expect(stored[WALLET_A].entries.map((entry) => entry.document.coin)).toEqual(['ETH']);
  });

  it('changes nothing when asked to update a pair that is not there', async () => {
    await service.add('BTC');

    await service.update('SOL', { interval: '1d' });

    expect(service.items().map((i) => i.coin)).toEqual(['BTC']);
    expect(service.getByCoin('BTC')?.interval).toBe('1h');
  });

  describe('a chart that still carries a full copy of its strategy', () => {
    const legacy = {
      ...item('BTC'),
      activeStrategy: {
        id: 's1',
        name: 'Old',
        rules: { long: { entry: { type: 'logical', operator: 'AND', conditions: [] } } },
      },
    } as unknown as WatchlistItemV0;

    // Une référence ne doit jamais pointer, même brièvement, sur une stratégie
    // absente de la bibliothèque.
    it('writes the recovered document to the library before the migrated item', async () => {
      storage.store.set('watchlist_items', { [WALLET_A]: [legacy] });

      const items = await service.load();

      expect(order).toEqual(['library.importMissing(s1)', 'storage.set']);
      expect(items[0].layout.strategyRefs).toEqual([{ strategyId: 's1', visible: true }]);
      expect('activeStrategy' in items[0]).toBe(false);
    });

    it('writes nothing when there is nothing to migrate', async () => {
      storage.store.set('watchlist_items', { [WALLET_A]: [item('BTC')] });

      await service.load();

      expect(order).toEqual([]);
    });
  });

  describe('the list stored before 2026-12-15', () => {
    it('reads it without rewriting it', async () => {
      storage.store.set('watchlist_items', { [WALLET_A]: [item('BTC', { interval: '4h' })] });

      const items = await service.load();

      expect(items).toEqual([
        {
          coin: 'BTC',
          interval: '4h',
          addedAt: 1,
          updatedAt: 1,
          schemaVersion: WATCHLIST_ITEM_SCHEMA_VERSION,
          layout: { activeIndicators: [], strategyRefs: [], expressionRefs: [] },
        },
      ]);
      expect(order).toEqual([]);
    });

    it('stores the current format at the next write, the old charts included', async () => {
      storage.store.set('watchlist_items', { [WALLET_A]: [item('BTC')] });
      await service.load();

      await service.add('ETH');

      const stored = storage.store.get('watchlist_items') as Record<string, WalletWatchlist>;
      expect(stored[WALLET_A].format).toBe(WALLET_WATCHLIST_FORMAT);
      expect(stored[WALLET_A].entries.map((entry) => entry.document.coin)).toEqual(['BTC', 'ETH']);
    });
  });

  // Le format de l'étape 1, aux listes à plat : celui que le navigateur du PC range peut-être.
  describe('the format stored from step 1 to step 5a', () => {
    const flat = {
      format: 2,
      entries: [
        {
          document: {
            coin: 'BTC',
            interval: '4h',
            addedAt: 1,
            updatedAt: 2,
            schemaVersion: 1,
            activeIndicators: [],
            strategyRefs: [{ strategyId: 'st_1', visible: true }],
            expressionRefs: [],
          },
          base: 0,
          baseDocument: null,
          pending: 'write',
          conflict: null,
        },
      ],
      account: null,
      journal: [],
      journalReadAt: 0,
    };

    it('reads it without rewriting it', async () => {
      storage.store.set('watchlist_items', { [WALLET_A]: flat });

      const [btc] = await service.load();

      expect(btc.layout.strategyRefs).toEqual([{ strategyId: 'st_1', visible: true }]);
      expect(storage.store.get('watchlist_items')).toEqual({ [WALLET_A]: flat });
      expect(order).toEqual([]);
    });

    it('stores the current format at the next write, the configuration in layout', async () => {
      storage.store.set('watchlist_items', { [WALLET_A]: flat });
      await service.load();

      await service.update('BTC', { interval: '1d' });

      const stored = storage.store.get('watchlist_items') as Record<string, WalletWatchlist>;
      expect(stored[WALLET_A].format).toBe(WALLET_WATCHLIST_FORMAT);
      expect(stored[WALLET_A].entries[0].document).toMatchObject({
        interval: '1d',
        layout: { strategyRefs: [{ strategyId: 'st_1', visible: true }] },
      });
      expect(stored[WALLET_A].entries[0].document).not.toHaveProperty('strategyRefs');
    });
  });

  // Une liste vide à l'écran se prendrait pour la vraie : la lecture doit échouer, et le stockage
  // rester tel qu'il était.
  it('fails to load a watchlist saved by a newer build, and leaves it untouched', async () => {
    const newer = { format: WALLET_WATCHLIST_FORMAT + 1, entries: [] };
    storage.store.set('watchlist_items', { [WALLET_A]: newer });

    await expect(service.load()).rejects.toThrow(/newer version/);
    await expect(service.add('BTC')).rejects.toThrow(/newer version/);

    expect(storage.store.get('watchlist_items')).toEqual({ [WALLET_A]: newer });
    expect(order).toEqual([]);
  });

  it('refuses to change a chart saved by a newer build, and writes nothing', async () => {
    const newerChart = {
      coin: 'BTC',
      interval: '1h',
      addedAt: 1,
      schemaVersion: WATCHLIST_ITEM_SCHEMA_VERSION + 1,
    };
    storage.store.set('watchlist_items', {
      [WALLET_A]: {
        format: WALLET_WATCHLIST_FORMAT,
        entries: [
          { document: newerChart, base: 0, baseDocument: null, pending: 'write', conflict: null },
        ],
        account: null,
        journal: [],
        journalReadAt: 0,
      },
    });
    await service.load();

    await expect(service.update('BTC', { interval: '4h' })).rejects.toThrow(/newer version/);
    expect(order).toEqual([]);
  });

  /**
   * Le chart enregistre l'intervalle et les indicateurs par deux gestes qu'il n'attend pas. Partis de
   * la même liste en mémoire, le second écrasait le premier : l'intervalle revenait à l'ancien.
   */
  it('keeps both of two changes made without waiting for each other', async () => {
    const ema = {
      id: 'ema-1',
      request: { name: 'ema', period: 21 },
      visible: true,
      color: '#FF9800',
    } as ActiveIndicator;
    await service.add('BTC');

    await Promise.all([
      service.update('BTC', { interval: '4h' }),
      service.update('BTC', { activeIndicators: [ema] }),
    ]);

    const expected = { interval: '4h', layout: { activeIndicators: [ema] } };
    expect(service.getByCoin('BTC')).toMatchObject(expected);
    expect((await service.load())[0]).toMatchObject(expected);
  });

  // Trancher un conflit est un geste : il s'écrit ici, sans réseau, et la synchronisation l'apprend.
  describe('a conflict settled by the user', () => {
    const inConflict = () =>
      service.updateWallet(WALLET_A, (watchlist) => ({
        ...watchlist,
        entries: [
          {
            document: { ...chart('BTC'), interval: '4h' },
            base: 2,
            pending: 'write',
            baseDocument: { ...chart('BTC'), interval: '1d' },
            conflict: { fields: [{ element: 'interval' }] },
          },
        ],
      }));

    it.each([
      ['device', '4h', 'write'],
      ['account', '1d', 'none'],
    ] as const)(
      'keeps the side chosen (%s), stores it and announces it',
      async (side, interval, pending) => {
        const announced: string[] = [];
        service.localChanges$.subscribe(({ coin }) => announced.push(coin));
        await inConflict();

        await service.resolveConflict('BTC', side);

        const [entry] = (await service.readWallet(WALLET_A)).entries;
        expect(entry).toMatchObject({ document: { interval }, pending, conflict: null });
        expect(service.getByCoin('BTC')?.interval).toBe(interval);
        expect(announced).toEqual(['BTC']);
      },
    );

    it('fails without changing anything when the storage refuses it', async () => {
      await inConflict();
      storage.failOnSet = true;

      await expect(service.resolveConflict('BTC', 'account')).rejects.toThrow('storage full');

      expect(service.getByCoin('BTC')?.interval).toBe('4h');
    });
  });

  describe('as the store of the sync', () => {
    // La synchronisation décide de ce qui part d'après ces annonces : un geste sans effet n'en fait pas.
    it('announces each gesture that changed a chart, and none that changed nothing', async () => {
      const announced: { address: string; coin: string }[] = [];
      service.localChanges$.subscribe((change) => announced.push(change));

      await service.add(' BTC ');
      await service.add('BTC');
      await service.update('BTC', { interval: '4h' });
      await service.update('BTC', { interval: '4h' });
      await service.remove('BTC');

      expect(announced).toEqual([
        { address: WALLET_A, coin: 'BTC' },
        { address: WALLET_A, coin: 'BTC' },
        { address: WALLET_A, coin: 'BTC' },
      ]);
    });

    // Un passage relit et réécrit la watchlist pendant qu'on fait des gestes : aucun ne perd l'autre.
    it('writes for the sync in the same queue as the gestures, without announcing it', async () => {
      const announced: string[] = [];
      service.localChanges$.subscribe(({ coin }) => announced.push(coin));
      await service.add('BTC');
      const linked = { serviceUrl: 'http://u', joinedAt: 1, lastSyncedAt: null };

      await Promise.all([
        service.update('BTC', { interval: '4h' }),
        service.updateWallet(WALLET_A, (watchlist) => ({ ...watchlist, account: linked })),
      ]);

      const stored = await service.readWallet(WALLET_A);
      expect(stored.account).toEqual(linked);
      expect(stored.entries[0].document.interval).toBe('4h');
      expect(announced).toEqual(['BTC', 'BTC']);
    });

    it('shows what the sync wrote for the current wallet, and nothing of another', async () => {
      await service.load();
      await service.updateWallet('0xbbb', (watchlist) => ({
        ...watchlist,
        entries: [
          {
            document: chart('ETH'),
            base: 1,
            pending: 'none',
            baseDocument: chart('ETH'),
            conflict: null,
          },
        ],
      }));
      expect(service.items()).toEqual([]);

      await service.updateWallet(WALLET_A, (watchlist) => ({
        ...watchlist,
        entries: [
          {
            document: chart('SOL'),
            base: 1,
            pending: 'none',
            baseDocument: chart('SOL'),
            conflict: null,
          },
        ],
      }));
      expect(service.items().map((one) => one.coin)).toEqual(['SOL']);
    });

    // Ouvrir le journal n'est pas un geste : rien ne doit partir au compte pour autant.
    it('marks the journal read without announcing a gesture, and shows the stored watchlist', async () => {
      const announced: string[] = [];
      service.localChanges$.subscribe(({ coin }) => announced.push(coin));
      await service.updateWallet(WALLET_A, (watchlist) => ({
        ...watchlist,
        journal: [{ at: 1, kind: 'added-from-account', name: 'BTC' }],
      }));
      expect(service.watchlist()?.journalReadAt).toBe(0);

      await service.markJournalRead();

      expect(service.watchlist()?.journalReadAt).toBeGreaterThan(0);
      expect((await service.readWallet(WALLET_A)).journalReadAt).toBeGreaterThan(0);
      expect(announced).toEqual([]);
    });

    it('writes nothing when the sync changes nothing', async () => {
      await service.add('BTC');
      order.length = 0;

      await service.updateWallet(WALLET_A, (watchlist) => watchlist);

      expect(order).toEqual([]);
    });
  });
});
