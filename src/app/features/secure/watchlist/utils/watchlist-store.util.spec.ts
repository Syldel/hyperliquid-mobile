import type { ActiveIndicator } from '@shared/components/indicator-picker/models/indicator.model';
import { StoredDataError } from '@storage/stored-data-error';
import {
  WATCHLIST_ITEM_SCHEMA_VERSION,
  type WatchlistItem,
  type WatchlistLayout,
} from '../models/watchlist-item.model';
import {
  WALLET_WATCHLIST_FORMAT,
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

/** Un chart dans la forme courante ; ses listes se donnent à plat, et vont dans `layout`. */
function chart(
  coin: string,
  extra: Partial<Omit<WatchlistItem, 'layout'> & WatchlistLayout> = {},
): WatchlistItem {
  const { activeIndicators = [], strategyRefs = [], expressionRefs = [], ...envelope } = extra;
  return {
    coin,
    interval: '1h',
    addedAt: 10,
    updatedAt: 10,
    schemaVersion: WATCHLIST_ITEM_SCHEMA_VERSION,
    ...envelope,
    layout: { activeIndicators, strategyRefs, expressionRefs },
  };
}

/** Un chart tel que le format 2 le rangeait, ses listes à plat. */
function flatChart(coin: string, extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    coin,
    interval: '1h',
    addedAt: 10,
    updatedAt: 10,
    schemaVersion: 1,
    activeIndicators: [],
    strategyRefs: [],
    expressionRefs: [],
    ...extra,
  };
}

/** Une watchlist rangée au format 2, une entrée par document donné. */
function flatWatchlist(...documents: Record<string, unknown>[]): Record<string, unknown> {
  return {
    format: 2,
    entries: documents.map((document) => ({
      document,
      base: 0,
      baseDocument: null,
      pending: 'write',
      conflict: null,
    })),
    account: null,
    journal: [],
    journalReadAt: 0,
  };
}

/** Une watchlist dont BTC est déjà rangé sur le compte, en version 3. */
function syncedBtc(document: WatchlistItem = chart('BTC')): WalletWatchlist {
  return {
    ...emptyWalletWatchlist(),
    entries: [{ document, base: 3, baseDocument: document, pending: 'none', conflict: null }],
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
          conflict: null,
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
      expect(entry.document.layout).toEqual({
        activeIndicators: [ema],
        strategyRefs: [{ strategyId: 'st_1', visible: false }],
        expressionRefs: [{ id: 'exp_1', visible: true }],
      });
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

  describe('the format of step 1, its lists flat', () => {
    it('puts the three lists of each chart in layout, and nothing else changes', () => {
      const stored = flatWatchlist(
        flatChart('BTC', {
          interval: '4h',
          updatedAt: 12,
          activeIndicators: [ema],
          strategyRefs: [{ strategyId: 'st_1', visible: false }],
          expressionRefs: [{ id: 'exp_1', visible: true }],
        }),
      );

      const read = readWalletWatchlist(stored);

      expect(read.format).toBe(WALLET_WATCHLIST_FORMAT);
      expect(read.entries).toEqual([
        {
          document: chart('BTC', {
            interval: '4h',
            updatedAt: 12,
            activeIndicators: [ema],
            strategyRefs: [{ strategyId: 'st_1', visible: false }],
            expressionRefs: [{ id: 'exp_1', visible: true }],
          }),
          base: 0,
          baseDocument: null,
          pending: 'write',
          conflict: null,
        },
      ]);
    });

    // La conversion se refait à chaque lecture tant que rien n'est écrit.
    it('converts the same way on every read', () => {
      const stored = flatWatchlist(flatChart('BTC'));

      expect(readWalletWatchlist(stored)).toEqual(readWalletWatchlist(stored));
    });

    it('keeps the sync state, the account and the journal as they were', () => {
      const btc = flatChart('BTC');
      const stored = {
        ...flatWatchlist(),
        entries: [{ document: btc, base: 2, baseDocument: btc, pending: 'none', conflict: null }],
        account: { serviceUrl: 'http://localhost:3010', joinedAt: 1, lastSyncedAt: 2 },
        journal: [{ at: 3, kind: 'joined', name: '1 chart' }],
        journalReadAt: 3,
      };

      const read = readWalletWatchlist(stored);

      expect(read.entries).toEqual([
        {
          document: chart('BTC'),
          base: 2,
          baseDocument: chart('BTC'),
          pending: 'none',
          conflict: null,
        },
      ]);
      expect(read.account).toEqual(stored.account);
      expect(read.journal).toEqual(stored.journal);
      expect(read.journalReadAt).toBe(3);
    });

    // Ce format n'a existé que sous la version 1 : une autre ne vient d'aucun build.
    it('refuses a document of another version than 1, naming the format', () => {
      expect(() =>
        readWalletWatchlist(flatWatchlist(flatChart('BTC', { schemaVersion: 2 }))),
      ).toThrow(/format 2 only ever held version 1 documents/);
    });

    it('refuses a document whose lists are missing', () => {
      const { strategyRefs: _dropped, ...withoutStrategies } = flatChart('BTC');

      expect(() => readWalletWatchlist(flatWatchlist(withoutStrategies))).toThrow(
        /"strategyRefs" is not a list/,
      );
    });

    // Aucun build n'a écrit ce format avec un intervalle qu'il ne connaissait pas.
    it('refuses an interval this build does not know', () => {
      expect(() =>
        readWalletWatchlist(flatWatchlist(flatChart('BTC', { interval: '2w' }))),
      ).toThrow(/"2w" is not a candle interval/);
    });
  });

  // Le format de l'étape 5a : la forme actuelle, quand aucun conflit ne pouvait attendre.
  describe('the format written by step 5a', () => {
    it('reads it as it is, without a conflict', () => {
      const btc = chart('BTC', { activeIndicators: [ema] });
      const stored = {
        format: 3,
        entries: [{ document: btc, base: 2, baseDocument: btc, pending: 'none' }],
        account: { serviceUrl: 'http://localhost:3010', joinedAt: 1, lastSyncedAt: 2 },
        journal: [],
        journalReadAt: 0,
      };

      expect(readWalletWatchlist(stored)).toEqual({
        ...stored,
        format: WALLET_WATCHLIST_FORMAT,
        entries: [{ document: btc, base: 2, baseDocument: btc, pending: 'none', conflict: null }],
      });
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

    it('writes the configuration in layout, never flat', () => {
      const written = withLocalAdd(emptyWalletWatchlist(), 'BTC', '1h', 5);

      expect(written.format).toBe(WALLET_WATCHLIST_FORMAT);
      expect(Object.keys(written.entries[0].document).sort()).toEqual([
        'addedAt',
        'coin',
        'interval',
        'layout',
        'schemaVersion',
        'updatedAt',
      ]);
    });

    // Une `StoredDataError` : l'écran montre son message tel quel (`loadFailureReason`).
    it('refuses a format written by a newer build, and says so to the user', () => {
      const newer = { format: WALLET_WATCHLIST_FORMAT + 1, entries: [] };

      expect(() => readWalletWatchlist(newer)).toThrow(StoredDataError);
      expect(() => readWalletWatchlist(newer)).toThrow(/Update the app/);
    });

    it('refuses a shape it does not know', () => {
      expect(() => readWalletWatchlist({ items: [] })).toThrow(/cannot read/);
    });

    it('refuses a document never sent that is not waiting to be sent', () => {
      const stored = {
        ...emptyWalletWatchlist(),
        entries: [
          { document: chart('BTC'), base: 0, baseDocument: null, pending: 'none', conflict: null },
        ],
      };

      expect(() => readWalletWatchlist(stored)).toThrow(/unreadable sync state/);
    });

    // Sans le contenu de sa version de référence, un chart ne pourrait plus être fusionné.
    it('refuses a document stored on the account without the content it rests on', () => {
      const stored = {
        ...emptyWalletWatchlist(),
        entries: [
          { document: chart('BTC'), base: 2, baseDocument: null, pending: 'write', conflict: null },
        ],
      };

      expect(() => readWalletWatchlist(stored)).toThrow(/unreadable sync state/);
    });

    // Un conflit qui attend un choix doit survivre à la relecture : le perdre ferait envoyer la
    // version d'ici sans que personne l'ait choisie.
    it('reads back a conflict waiting for a choice', () => {
      const theirs = chart('BTC', { interval: '1d' });
      const waiting: WalletWatchlist = {
        ...emptyWalletWatchlist(),
        entries: [
          {
            document: chart('BTC', { interval: '4h' }),
            base: 4,
            baseDocument: theirs,
            pending: 'write',
            conflict: { fields: [{ element: 'interval' }] },
          },
          {
            document: chart('ETH', { interval: '4h' }),
            base: 2,
            baseDocument: chart('ETH', { interval: '1d' }),
            pending: 'write',
            conflict: {
              fields: [
                { element: 'indicator', id: 'ema-a', field: 'settings' },
                { element: 'indicator', id: 'ema-a', field: 'visible' },
                { element: 'strategy', id: 'st_1' },
                { element: 'expression', id: 'exp_1' },
              ],
            },
          },
        ],
      };

      expect(readWalletWatchlist(JSON.parse(JSON.stringify(waiting)))).toEqual(waiting);
    });

    it.each([
      ['not an object', 'yes'],
      ['without its fields', {}],
      ['with no field', { fields: [] }],
      ['with a field this build does not know', { fields: [{ element: 'zoom' }] }],
      [
        'with an indicator it does not name',
        { fields: [{ element: 'indicator', field: 'visible' }] },
      ],
      [
        'with an unknown part of an indicator',
        { fields: [{ element: 'indicator', id: 'a', field: 'x' }] },
      ],
      [
        'with a strategy it does not name',
        { fields: [{ element: 'interval' }, { element: 'strategy' }] },
      ],
      // La forme d'avant le 2026-12-22 : la version commune, au lieu des champs.
      ['with the common version of before', { reference: chart('BTC') }],
    ])('refuses a conflict it cannot read (%s)', (_case, conflict) => {
      const stored = {
        ...emptyWalletWatchlist(),
        entries: [
          {
            document: chart('BTC'),
            base: 4,
            baseDocument: chart('BTC'),
            pending: 'write',
            conflict,
          },
        ],
      };

      expect(() => readWalletWatchlist(stored)).toThrow(
        /Watchlist entry 1 \(BTC\) carries an unreadable sync state/,
      );
    });

    // Un conflit n'attend que sur une écriture qui repose sur une version du compte.
    it.each([
      ['nothing to send', 4, chart('BTC'), 'none'],
      ['a removal', 4, chart('BTC'), 'delete'],
      ['a chart never stored on the account', 0, null, 'write'],
    ])('refuses a conflict on %s', (_case, base, baseDocument, pending) => {
      const stored = {
        ...emptyWalletWatchlist(),
        entries: [
          {
            document: chart('BTC'),
            base,
            baseDocument,
            pending,
            conflict: { fields: [{ element: 'interval' }] },
          },
        ],
      };

      expect(() => readWalletWatchlist(stored)).toThrow(/unreadable sync state/);
    });

    it('refuses a current document whose lists are missing', () => {
      const { activeIndicators: _dropped, ...otherLists } = chart('BTC').layout;
      const stored = {
        ...emptyWalletWatchlist(),
        entries: [
          {
            document: { ...chart('BTC'), layout: otherLists },
            base: 0,
            baseDocument: null,
            pending: 'write',
            conflict: null,
          },
        ],
      };

      expect(() => readWalletWatchlist(stored)).toThrow(/"activeIndicators" is not a list/);
    });

    // Les listes à plat dans le format courant : une donnée abîmée, pas une forme à deviner.
    it('refuses a current document without layout', () => {
      const stored = {
        ...emptyWalletWatchlist(),
        entries: [
          {
            document: flatChart('BTC'),
            base: 0,
            baseDocument: null,
            pending: 'write',
            conflict: null,
          },
        ],
      };

      expect(() => readWalletWatchlist(stored)).toThrow(/"layout" is not an object/);
    });

    // Le contrat admet tout intervalle bien formé : un build plus récent peut en connaître d'autres.
    it('keeps whole a chart whose interval this build does not know, as a newer one', () => {
      const later = { ...chart('BTC'), interval: '2w', layout: { panes: [] } };
      const stored = {
        ...emptyWalletWatchlist(),
        entries: [
          { document: later, base: 0, baseDocument: null, pending: 'write', conflict: null },
        ],
      };

      const [entry] = readWalletWatchlist(stored).entries;

      expect(entry.document).toEqual(later);
      expect(isNewerThanThisBuild(entry.document)).toBe(true);
    });

    it('refuses an interval the contract would refuse too', () => {
      const stored = {
        ...emptyWalletWatchlist(),
        entries: [
          {
            document: { ...chart('BTC'), interval: '4H' },
            base: 0,
            baseDocument: null,
            pending: 'write',
            conflict: null,
          },
        ],
      };

      expect(() => readWalletWatchlist(stored)).toThrow(/"4H" is not a candle interval/);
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
        entries: [
          { document: newer, base: 0, baseDocument: null, pending: 'write', conflict: null },
        ],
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
    expect(revived.entries[0]).toMatchObject({ base: 3, pending: 'write', conflict: null });
    expect(revived.entries[0].document).toEqual(
      chart('BTC', { interval: '4h', addedAt: 20, updatedAt: 20 }),
    );
  });
});

describe('withLocalChange', () => {
  it('writes the change, dates it and marks the chart to be sent at the same base', () => {
    const changed = withLocalChange(syncedBtc(), 'BTC', { interval: '4h' }, 99);

    expect(changed.entries[0]).toMatchObject({ base: 3, pending: 'write', conflict: null });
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
    expect(liveItems(changed)[1].layout.activeIndicators).toEqual([ema]);
  });

  // Les listes vont dans `layout`, l'intervalle reste dans l'enveloppe : jamais l'inverse.
  it('puts each list in layout and the interval in the envelope, keeping the other lists', () => {
    const refs = [{ strategyId: 'st_1', visible: true }];
    const watchlist = syncedBtc(chart('BTC', { activeIndicators: [ema] }));

    const changed = withLocalChange(watchlist, 'BTC', { interval: '1d', strategyRefs: refs }, 99);

    expect(changed.entries[0].document).toEqual(
      chart('BTC', {
        interval: '1d',
        updatedAt: 99,
        activeIndicators: [ema],
        strategyRefs: refs,
      }),
    );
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

  // L'enregistrer sur un autre intervalle remplacerait celui qu'un build plus récent a choisi.
  it('refuses to rewrite a chart whose interval this build does not know', () => {
    const later = { ...chart('BTC'), interval: '2w' } as unknown as WatchlistItem;

    expect(() => withLocalChange(syncedBtc(later), 'BTC', { activeIndicators: [ema] }, 1)).toThrow(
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
    expect(removed.entries[0]).toMatchObject({ base: 3, pending: 'delete', conflict: null });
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
