import type { ActiveIndicator } from '@shared/components/indicator-picker/models/indicator.model';
import { StoredDataError } from '@storage/stored-data-error';
import { WATCHLIST_ITEM_SCHEMA_VERSION, type WatchlistItem } from '../models/watchlist-item.model';
import {
  emptyWalletWatchlist,
  isNewerThanThisBuild,
  liveItems,
  readWalletWatchlist,
  withLocalAdd,
  withLocalChange,
  withLocalRemoval,
  type WalletWatchlist,
} from './watchlist-store.util';

const ema: ActiveIndicator = {
  id: 'ema-1',
  request: { name: 'ema', period: 21 },
  visible: true,
  color: '#FF9800',
};

function chart(coin: string, extra: Partial<WatchlistItem> = {}): WatchlistItem {
  return {
    coin,
    interval: '1h',
    addedAt: 10,
    updatedAt: 10,
    schemaVersion: WATCHLIST_ITEM_SCHEMA_VERSION,
    activeIndicators: [],
    strategyRefs: [],
    expressionRefs: [],
    ...extra,
  };
}

/** Une watchlist dont BTC est déjà rangé sur le compte, en version 3. */
function syncedBtc(document: WatchlistItem = chart('BTC')): WalletWatchlist {
  return {
    ...emptyWalletWatchlist(),
    entries: [{ document, base: 3, baseDocument: document, pending: 'none' }],
  };
}

describe('readWalletWatchlist', () => {
  it('reads nothing stored as an empty watchlist', () => {
    expect(readWalletWatchlist(undefined)).toEqual(emptyWalletWatchlist());
    expect(readWalletWatchlist(null)).toEqual(emptyWalletWatchlist());
  });

  describe('the bare list written before 2026-12-15', () => {
    it('turns each item into a document waiting to be sent, on an account not joined yet', () => {
      const read = readWalletWatchlist([{ coin: 'BTC', interval: '4h', addedAt: 42 }]);

      expect(read.account).toBeNull();
      expect(read.entries).toEqual([
        {
          document: chart('BTC', { interval: '4h', addedAt: 42, updatedAt: 42 }),
          base: 0,
          baseDocument: null,
          pending: 'write',
        },
      ]);
    });

    // La conversion se refait à chaque lecture tant que rien n'est écrit : elle doit rendre la même
    // chose à chaque fois, d'où `updatedAt` pris sur `addedAt` et non sur l'heure de lecture.
    it('converts the same way on every read', () => {
      const stored = [{ coin: 'BTC', interval: '1h', addedAt: 42 }];

      expect(readWalletWatchlist(stored)).toEqual(readWalletWatchlist(stored));
    });

    it('keeps the indicators, strategies and expressions of a chart', () => {
      const stored = {
        coin: 'xyz:BRENTOIL',
        interval: '1d',
        addedAt: 1,
        activeIndicators: [ema],
        strategyRefs: [{ strategyId: 'st_1', visible: false }],
        expressionRefs: [{ id: 'exp_1', visible: true }],
      };

      const [entry] = readWalletWatchlist([stored]).entries;

      expect(entry.document.coin).toBe('xyz:BRENTOIL');
      expect(entry.document.activeIndicators).toEqual([ema]);
      expect(entry.document.strategyRefs).toEqual([{ strategyId: 'st_1', visible: false }]);
      expect(entry.document.expressionRefs).toEqual([{ id: 'exp_1', visible: true }]);
    });

    // Le convertir ici, c'était perdre la copie : elle doit d'abord rejoindre la bibliothèque.
    it('refuses an item that still carries a copy of its strategy', () => {
      const stored = [{ coin: 'BTC', interval: '1h', addedAt: 1, activeStrategy: { id: 's1' } }];

      expect(() => readWalletWatchlist(stored)).toThrow(/migrateLegacyWatchlistStrategies/);
    });

    it('refuses a field no version of the app ever wrote, naming it', () => {
      const stored = [{ coin: 'BTC', interval: '1h', addedAt: 1, favourite: true }];

      expect(() => readWalletWatchlist(stored)).toThrow(/"favourite"/);
    });

    it('refuses an item whose interval is not a candle interval', () => {
      expect(() => readWalletWatchlist([{ coin: 'BTC', interval: '2d', addedAt: 1 }])).toThrow(
        /"2d" is not a candle interval/,
      );
    });

    it('refuses two charts for the same pair, naming it', () => {
      const stored = [
        { coin: 'BTC', interval: '1h', addedAt: 1 },
        { coin: 'BTC', interval: '4h', addedAt: 2 },
      ];

      expect(() => readWalletWatchlist(stored)).toThrow(/two charts for BTC/);
    });
  });

  describe('the current format', () => {
    it('reads back what it wrote', () => {
      const written = withLocalChange(
        withLocalAdd(emptyWalletWatchlist(), 'BTC', '1h', 5),
        'BTC',
        { activeIndicators: [ema] },
        6,
      );

      expect(readWalletWatchlist(JSON.parse(JSON.stringify(written)))).toEqual(written);
    });

    // Une `StoredDataError` : l'écran montre son message tel quel (`loadFailureReason`).
    it('refuses a format written by a newer build, and says so to the user', () => {
      expect(() => readWalletWatchlist({ format: 3, entries: [] })).toThrow(StoredDataError);
      expect(() => readWalletWatchlist({ format: 3, entries: [] })).toThrow(/Update the app/);
    });

    it('refuses a shape it does not know', () => {
      expect(() => readWalletWatchlist({ items: [] })).toThrow(/cannot read/);
    });

    it('refuses a document never sent that is not waiting to be sent', () => {
      const stored = {
        ...emptyWalletWatchlist(),
        entries: [{ document: chart('BTC'), base: 0, baseDocument: null, pending: 'none' }],
      };

      expect(() => readWalletWatchlist(stored)).toThrow(/unreadable sync state/);
    });

    // Sans le contenu de sa version de référence, un chart ne pourrait plus être fusionné.
    it('refuses a document stored on the account without the content it rests on', () => {
      const stored = {
        ...emptyWalletWatchlist(),
        entries: [{ document: chart('BTC'), base: 2, baseDocument: null, pending: 'write' }],
      };

      expect(() => readWalletWatchlist(stored)).toThrow(/unreadable sync state/);
    });

    it('refuses a current document whose lists are missing', () => {
      const { activeIndicators: _dropped, ...withoutIndicators } = chart('BTC');
      const stored = {
        ...emptyWalletWatchlist(),
        entries: [{ document: withoutIndicators, base: 0, baseDocument: null, pending: 'write' }],
      };

      expect(() => readWalletWatchlist(stored)).toThrow(/"activeIndicators" is not a list/);
    });

    // Un document plus récent garde ce que ce build ne connaît pas : le lire, c'est le garder entier.
    it('keeps a document written by a newer build whole, without reading its content', () => {
      const newer = {
        coin: 'BTC',
        interval: '1h',
        addedAt: 1,
        schemaVersion: WATCHLIST_ITEM_SCHEMA_VERSION + 1,
        layout: { panes: [] },
      };
      const stored = {
        ...emptyWalletWatchlist(),
        entries: [{ document: newer, base: 0, baseDocument: null, pending: 'write' }],
      };

      const [entry] = readWalletWatchlist(stored).entries;

      expect(entry.document).toEqual(newer);
      expect(isNewerThanThisBuild(entry.document)).toBe(true);
    });
  });
});

describe('withLocalAdd', () => {
  it('adds an empty chart at the end, waiting to be sent', () => {
    const added = withLocalAdd(
      withLocalAdd(emptyWalletWatchlist(), 'BTC', '1h', 5),
      'ETH',
      '4h',
      7,
    );

    expect(liveItems(added)).toEqual([
      chart('BTC', { addedAt: 5, updatedAt: 5 }),
      chart('ETH', { interval: '4h', addedAt: 7, updatedAt: 7 }),
    ]);
    expect(added.entries.every((entry) => entry.pending === 'write' && entry.base === 0)).toBe(
      true,
    );
  });

  it('changes nothing when the pair is already there, its interval included', () => {
    const watchlist = withLocalAdd(emptyWalletWatchlist(), 'BTC', '1h', 5);

    expect(withLocalAdd(watchlist, 'BTC', '4h', 9)).toBe(watchlist);
  });

  // Rajouter une paire retirée la fait revivre sur la même entrée — la même version du compte —,
  // mais vierge : l'ancienne configuration n'est pas restaurée.
  it('revives a removed pair on the same entry, with an empty chart', () => {
    const removed = withLocalRemoval(syncedBtc(chart('BTC', { activeIndicators: [ema] })), 'BTC');

    const revived = withLocalAdd(removed, 'BTC', '4h', 20);

    expect(revived.entries).toHaveLength(1);
    expect(revived.entries[0]).toMatchObject({ base: 3, pending: 'write' });
    expect(revived.entries[0].document).toEqual(
      chart('BTC', { interval: '4h', addedAt: 20, updatedAt: 20 }),
    );
  });
});

describe('withLocalChange', () => {
  it('writes the change, dates it and marks the chart to be sent at the same base', () => {
    const changed = withLocalChange(syncedBtc(), 'BTC', { interval: '4h' }, 99);

    expect(changed.entries[0]).toMatchObject({ base: 3, pending: 'write' });
    expect(changed.entries[0].document).toEqual(chart('BTC', { interval: '4h', updatedAt: 99 }));
    // La version de référence ne bouge pas : c'est elle que la fusion comparera.
    expect(changed.entries[0].baseDocument).toEqual(chart('BTC'));
  });

  it('touches only the named pair', () => {
    const watchlist = withLocalAdd(
      withLocalAdd(emptyWalletWatchlist(), 'BTC', '1h', 1),
      'ETH',
      '1h',
      2,
    );

    const changed = withLocalChange(watchlist, 'ETH', { activeIndicators: [ema] }, 3);

    expect(liveItems(changed)[0]).toEqual(liveItems(watchlist)[0]);
    expect(liveItems(changed)[1].activeIndicators).toEqual([ema]);
  });

  // Un geste sans effet ne doit pas faire partir un envoi vers le compte.
  it('rewrites nothing when the change changes nothing', () => {
    const watchlist = syncedBtc(chart('BTC', { activeIndicators: [ema] }));

    expect(withLocalChange(watchlist, 'BTC', { activeIndicators: [{ ...ema }] }, 99)).toBe(
      watchlist,
    );
  });

  // `{ interval: undefined }` étalé tel quel aurait écrit un chart sans intervalle.
  it('leaves a field passed as undefined as it was', () => {
    const watchlist = syncedBtc();

    expect(withLocalChange(watchlist, 'BTC', { interval: undefined }, 99)).toBe(watchlist);
  });

  it('changes nothing for a pair that is not there, or that was removed', () => {
    const removed = withLocalRemoval(syncedBtc(), 'BTC');

    expect(withLocalChange(removed, 'BTC', { interval: '4h' }, 1)).toBe(removed);
    expect(withLocalChange(removed, 'ETH', { interval: '4h' }, 1)).toBe(removed);
  });

  it('refuses to rewrite a chart saved by a newer build', () => {
    const newer = chart('BTC', { schemaVersion: WATCHLIST_ITEM_SCHEMA_VERSION + 1 });

    expect(() => withLocalChange(syncedBtc(newer), 'BTC', { interval: '4h' }, 1)).toThrow(
      /newer version of the app/,
    );
  });
});

describe('withLocalRemoval', () => {
  it('drops a chart the account never had', () => {
    const watchlist = withLocalAdd(emptyWalletWatchlist(), 'BTC', '1h', 1);

    expect(withLocalRemoval(watchlist, 'BTC').entries).toEqual([]);
  });

  // L'effacer tout de suite le ferait revenir à la synchronisation suivante, que le compte range
  // toujours : il reste caché jusqu'à ce que le compte ait pris la suppression.
  it('keeps a chart the account has as a hidden deletion waiting to be sent', () => {
    const removed = withLocalRemoval(syncedBtc(), 'BTC');

    expect(liveItems(removed)).toEqual([]);
    expect(removed.entries[0]).toMatchObject({ base: 3, pending: 'delete' });
    expect(removed.entries[0].document).toEqual(chart('BTC'));
  });

  it('removes a chart saved by a newer build: nothing of it is rewritten', () => {
    const newer = chart('BTC', { schemaVersion: WATCHLIST_ITEM_SCHEMA_VERSION + 1 });

    expect(liveItems(withLocalRemoval(syncedBtc(newer), 'BTC'))).toEqual([]);
  });

  it('changes nothing for a pair that is not there', () => {
    const watchlist = syncedBtc();

    expect(withLocalRemoval(watchlist, 'ETH')).toBe(watchlist);
  });
});
