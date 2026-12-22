import type { ActiveIndicator } from '@shared/components/indicator-picker/models/indicator.model';
import { StoredDataError } from '@storage/stored-data-error';
import { HttpErrorResponse } from '@angular/common/http';
import { applyConflict, applyPull } from '@sync/sync-pass.util';
import {
  WATCHLIST_ITEM_SCHEMA_VERSION,
  type WatchlistItem,
  type WatchlistLayout,
} from '../models/watchlist-item.model';
import {
  applyChartJoin,
  chartConflictsOf,
  chartFailureOf,
  chartJoinAsksNothing,
  chartRules,
  documentOfRecord,
  keepOpenCharts,
  planChartJoin,
  resolveChartConflict,
  sameChartContent,
  settleChartDisagreement,
  type ChartRecord,
} from './chart-sync.util';
import {
  emptyWalletWatchlist,
  withLocalChange,
  withLocalRemoval,
  type ConflictField,
  type WalletWatchlist,
  type WatchlistEntry,
} from './watchlist-store.util';

const NOW = 5_000;
const SERVICE = 'http://localhost:3010';
const NO_NAMES = () => undefined;

const ema: ActiveIndicator = {
  id: 'ema-a',
  request: { name: 'ema', period: 21 },
  visible: true,
  color: '#2962FF',
};

function chart(
  coin: string,
  extra: Partial<Omit<WatchlistItem, 'layout'>> & Partial<WatchlistLayout> = {},
): WatchlistItem {
  const { activeIndicators = [], strategyRefs = [], expressionRefs = [], ...envelope } = extra;
  return {
    coin,
    interval: '1h',
    addedAt: 100,
    updatedAt: 100,
    schemaVersion: WATCHLIST_ITEM_SCHEMA_VERSION,
    ...envelope,
    layout: { activeIndicators, strategyRefs, expressionRefs },
  };
}

/** Ce que `GET /charts` rend pour ce chart, à cette version. */
function record(document: WatchlistItem, version: number, deletedAt: string | null = null) {
  return {
    ...document,
    version,
    storedAt: '2026-12-15T10:00:00.000Z',
    deletedAt,
  } as ChartRecord;
}

function entry(
  document: WatchlistItem,
  base: number,
  pending: WatchlistEntry['pending'],
  baseDocument: WatchlistItem | null = base === 0 ? null : document,
): WatchlistEntry {
  return { document, base, pending, baseDocument, conflict: null };
}

/** Une entrée dont le conflit attend un choix, sur ces champs. */
function waiting(entry: WatchlistEntry, ...fields: ConflictField[]): WatchlistEntry {
  return { ...entry, conflict: { fields } };
}

function watchlist(...entries: WatchlistEntry[]): WalletWatchlist {
  return { ...emptyWalletWatchlist(), entries };
}

describe('documentOfRecord', () => {
  it('returns the chart without what the account writes for itself', () => {
    const btc = chart('BTC', { activeIndicators: [ema] });

    expect(documentOfRecord(record(btc, 3))).toEqual(btc);
  });

  // Le compte range la configuration sans la lire : elle se relit comme un chart rangé ici.
  it('refuses a chart this build cannot read, naming its pair and the account', () => {
    // Le type du contrat promet `WatchlistLayout` ; rien ne le garantit, le compte ne le lit pas.
    const broken = {
      ...record(chart('xyz:BRENTOIL'), 2),
      layout: { activeIndicators: [] },
    } as unknown as ChartRecord;

    expect(() => documentOfRecord(broken)).toThrow(StoredDataError);
    expect(() => documentOfRecord(broken)).toThrow(
      'The xyz:BRENTOIL chart on the account cannot be read ("strategyRefs" is not a list): nothing was changed here.',
    );
  });

  it('keeps whole a chart saved by a newer build', () => {
    const newer = { ...chart('BTC'), schemaVersion: 2, layout: { panes: [] } };

    expect(documentOfRecord(record(newer as unknown as WatchlistItem, 4))).toEqual(newer);
  });
});

describe('sameChartContent', () => {
  // Deux appareils qui font le même geste n'ont pas fait deux charts différents.
  it('ignores the dates', () => {
    expect(sameChartContent(chart('BTC'), chart('BTC', { addedAt: 1, updatedAt: 2 }))).toBe(true);
  });

  it('sees a change of interval or of configuration', () => {
    expect(sameChartContent(chart('BTC'), chart('BTC', { interval: '4h' }))).toBe(false);
    expect(sameChartContent(chart('BTC'), chart('BTC', { activeIndicators: [ema] }))).toBe(false);
  });
});

describe('settleChartDisagreement', () => {
  const settle = (local: WatchlistEntry, current: ChartRecord | null) =>
    settleChartDisagreement(local, current, NOW, NO_NAMES);

  describe('a write refused by the account', () => {
    it('sends it again as a creation when the account holds nothing', () => {
      const mine = chart('BTC', { interval: '4h' });

      expect(settle(entry(mine, 3, 'write', chart('BTC')), null)).toEqual({
        entries: [entry(mine, 0, 'write', null)],
        events: [{ at: NOW, kind: 'sent-back', name: 'BTC' }],
      });
    });

    // « Le chart retiré d'un côté, modifié de l'autre : le chart, modifié ; annoncé. »
    it('keeps the chart changed here over a removal elsewhere, and says so', () => {
      const mine = chart('BTC', { interval: '4h' });
      const trace = record(chart('BTC'), 4, '2026-12-15T11:00:00.000Z');

      expect(settle(entry(mine, 3, 'write', chart('BTC')), trace)).toEqual({
        entries: [entry(mine, 4, 'write', chart('BTC'))],
        events: [{ at: NOW, kind: 'kept-after-deletion', name: 'BTC' }],
      });
    });

    // Rajouter une paire retirée ailleurs la fait revivre : il n'y a rien à annoncer.
    it('brings a trace back to life without a word when the pair was only added here', () => {
      const mine = chart('BTC');
      const trace = record(
        chart('BTC', { activeIndicators: [ema] }),
        4,
        '2026-12-15T11:00:00.000Z',
      );

      const settled = settle(entry(mine, 0, 'write'), trace);

      expect(settled.entries).toEqual([
        entry(mine, 4, 'write', chart('BTC', { activeIndicators: [ema] })),
      ]);
      expect(settled.events).toEqual([]);
    });

    it('merges with the account’s chart, and writes the merge at its version', () => {
      const common = chart('BTC');
      const mine = chart('BTC', { interval: '4h', updatedAt: 300 });
      const theirs = chart('BTC', { activeIndicators: [ema], updatedAt: 200 });

      expect(settle(entry(mine, 3, 'write', common), record(theirs, 4))).toEqual({
        entries: [
          entry(
            chart('BTC', { interval: '4h', activeIndicators: [ema], updatedAt: 300 }),
            4,
            'write',
            theirs,
          ),
        ],
        events: [{ at: NOW, kind: 'merged', name: 'BTC' }],
      });
    });

    // Une fusion qui rend le chart du compte n'a rien à renvoyer.
    it('sends nothing when the merge is the account’s chart', () => {
      const theirs = chart('BTC', { interval: '4h', updatedAt: 200 });

      const settled = settle(
        entry(chart('BTC', { interval: '4h', updatedAt: 300 }), 3, 'write', chart('BTC')),
        record(theirs, 4),
      );

      expect(settled.entries).toEqual([entry(theirs, 4, 'none', theirs)]);
    });

    // Le même champ changé des deux côtés : la fusion ne choisit pas, l'utilisateur tranchera.
    it('keeps a true conflict waiting: what was done here, the other changes, and nothing sent', () => {
      const common = chart('BTC', { strategyRefs: [{ strategyId: 'st_1', visible: true }] });
      const mine = chart('BTC', {
        interval: '4h',
        strategyRefs: [{ strategyId: 'st_1', visible: false }],
      });
      const theirs = chart('BTC', {
        interval: '1d',
        strategyRefs: [{ strategyId: 'st_1', visible: true }],
        activeIndicators: [ema],
      });

      expect(settle(entry(mine, 3, 'write', common), record(theirs, 4))).toEqual({
        entries: [
          waiting(
            entry(
              chart('BTC', {
                interval: '4h',
                strategyRefs: [{ strategyId: 'st_1', visible: false }],
                activeIndicators: [ema],
              }),
              4,
              'write',
              theirs,
            ),
            { element: 'interval' },
          ),
        ],
        events: [
          {
            at: NOW,
            kind: 'conflict',
            name: 'BTC',
            detail: 'interval: 4H here, 1D on the account',
          },
        ],
      });
    });

    it('names in the journal each conflict, and what was kept although removed', () => {
      const settled = settleChartDisagreement(
        entry(
          chart('BTC', { interval: '4h', strategyRefs: [{ strategyId: 'st_1', visible: false }] }),
          3,
          'write',
          chart('BTC', { strategyRefs: [{ strategyId: 'st_1', visible: true }] }),
        ),
        record(chart('BTC', { interval: '1d' }), 4),
        NOW,
        (id) => (id === 'st_1' ? 'Breakout' : undefined),
      );

      expect(settled.events).toEqual([
        {
          at: NOW,
          kind: 'conflict',
          name: 'BTC',
          detail:
            'interval: 4H here, 1D on the account; ' +
            'strategy “Breakout” removed on another device but changed here: kept',
        },
      ]);
    });

    // Rien n'est perdu, rien n'est à choisir : la fusion part sans attendre.
    it('merges without waiting when what was removed on one side was changed on the other', () => {
      const settled = settle(
        entry(
          chart('BTC', { strategyRefs: [{ strategyId: 'st_1', visible: false }] }),
          3,
          'write',
          chart('BTC', { strategyRefs: [{ strategyId: 'st_1', visible: true }] }),
        ),
        record(chart('BTC'), 4),
      );

      expect(settled.entries[0].conflict).toBeNull();
      expect(settled.events).toEqual([
        {
          at: NOW,
          kind: 'merged',
          name: 'BTC',
          detail: 'strategy “st_1” removed on another device but changed here: kept',
        },
      ]);
    });

    // Fusionner un chart que ce build ne lit pas perdrait ce qu'il ignore.
    it('keeps the account’s chart saved by a newer build, and says the changes here were lost', () => {
      const newer = { ...chart('BTC'), schemaVersion: 2 } as WatchlistItem;

      const settled = settle(entry(chart('BTC', { interval: '4h' }), 3, 'write', chart('BTC')), {
        ...record(newer, 4),
      });

      expect(settled.entries).toEqual([entry(newer, 4, 'none', newer)]);
      expect(settled.events).toEqual([
        {
          at: NOW,
          kind: 'updated-from-account',
          name: 'BTC',
          detail:
            'one of the two versions was saved by a newer version of the app: the one on the ' +
            'account was kept, the changes made here were not',
        },
      ]);
    });
  });

  describe('a deletion refused by the account', () => {
    it('is done when the account holds nothing, or a trace', () => {
      const removed = entry(chart('BTC'), 3, 'delete');

      expect(settle(removed, null)).toEqual({ entries: [], events: [] });
      expect(settle(removed, record(chart('BTC'), 4, '2026-12-15T11:00:00.000Z'))).toEqual({
        entries: [],
        events: [],
      });
    });

    // Retiré ici, intact ailleurs : la version a pu monter sans que le contenu change.
    it('is sent again at the account’s version when the content did not change elsewhere', () => {
      const btc = chart('BTC');

      expect(settle(entry(btc, 3, 'delete'), record(chart('BTC', { updatedAt: 900 }), 4))).toEqual({
        entries: [entry(chart('BTC', { updatedAt: 900 }), 4, 'delete')],
        events: [],
      });
    });

    it('is not applied when the chart changed elsewhere: the account’s chart stays, and says so', () => {
      const theirs = chart('BTC', { activeIndicators: [ema] });

      expect(settle(entry(chart('BTC'), 3, 'delete'), record(theirs, 4))).toEqual({
        entries: [entry(theirs, 4, 'none')],
        events: [{ at: NOW, kind: 'deletion-not-applied', name: 'BTC' }],
      });
    });
  });

  describe('an account holding an older version than this chart rests on', () => {
    it('takes the account’s version, and says the account went back', () => {
      const theirs = chart('BTC', { interval: '1d' });

      expect(settle(entry(chart('BTC'), 5, 'none'), record(theirs, 2))).toEqual({
        entries: [entry(theirs, 2, 'none')],
        events: [
          {
            at: NOW,
            kind: 'updated-from-account',
            name: 'BTC',
            detail: 'the account went back to an earlier version',
          },
        ],
      });
    });
  });
});

/** Les règles branchées dans le passage commun : ce que `CollectionSync` en fera. */
describe('chartRules in the shared pass', () => {
  const rules = chartRules();

  it('brings a chart changed elsewhere, with the content of its new version as reference', () => {
    const theirs = chart('BTC', { activeIndicators: [ema] });

    const { collection } = applyPull(
      watchlist(entry(chart('BTC'), 2, 'none')),
      [record(theirs, 3)],
      rules,
      NOW,
    );

    expect(collection.entries).toEqual([entry(theirs, 3, 'none', theirs)]);
  });

  it('brings a pair added elsewhere, and says so', () => {
    const eth = chart('ETH');

    const { collection } = applyPull(watchlist(), [record(eth, 1)], rules, NOW);

    expect(collection.entries).toEqual([entry(eth, 1, 'none')]);
    expect(collection.journal).toEqual([{ at: NOW, kind: 'added-from-account', name: 'ETH' }]);
  });

  // Le passage retente une fois une écriture en conflit restée sous la même identité : la fusion
  // doit donc rester sous la même paire, en attente.
  it('leaves a merge waiting under the same pair after a conflict', () => {
    const conflicted = applyConflict(
      watchlist(entry(chart('BTC', { interval: '4h' }), 3, 'write', chart('BTC'))),
      'BTC',
      record(chart('BTC', { activeIndicators: [ema] }), 4),
      rules,
      NOW,
    );

    expect(conflicted.entries).toHaveLength(1);
    expect(conflicted.entries[0]).toMatchObject({ base: 4, pending: 'write' });
    expect(conflicted.entries[0].document.coin).toBe('BTC');
    expect(rules.held?.(conflicted.entries[0])).toBe(false);
  });

  // Le passage ne l'enverra pas : il attend le choix de l'utilisateur.
  it('holds a true conflict back from sending after a refused write', () => {
    const conflicted = applyConflict(
      watchlist(entry(chart('BTC', { interval: '4h' }), 3, 'write', chart('BTC'))),
      'BTC',
      record(chart('BTC', { interval: '1d' }), 4),
      rules,
      NOW,
    );

    expect(conflicted.entries[0]).toMatchObject({ base: 4, pending: 'write' });
    expect(rules.held?.(conflicted.entries[0])).toBe(true);
    expect(conflicted.journal.map((event) => event.kind)).toEqual(['conflict']);
  });
});

describe('a conflict waiting for a choice', () => {
  const theirs = chart('BTC', { interval: '1d', updatedAt: 200 });
  /** Ici : BTC passé en 4H et une EMA ajoutée ; ailleurs, en 1D. */
  const conflicted = () =>
    watchlist(
      waiting(
        entry(
          chart('BTC', { interval: '4h', activeIndicators: [ema], updatedAt: 300 }),
          4,
          'write',
          theirs,
        ),
        { element: 'interval' },
      ),
      entry(chart('ETH'), 2, 'write'),
    );
  const rules = chartRules();

  it('names its conflicts, and is held from sending', () => {
    const [btc, eth] = conflicted().entries;

    expect(chartConflictsOf(btc)).toEqual([
      {
        kind: 'changed-on-both',
        element: { kind: 'interval' },
        field: 'interval',
        here: '4h',
        account: '1d',
      },
    ]);
    expect(rules.held?.(btc)).toBe(true);
    expect(rules.held?.(eth)).toBe(false);
  });

  // Un geste sur un autre champ ne règle rien : le conflit attend toujours.
  it('keeps waiting after a change made here to something else', () => {
    const changed = withLocalChange(conflicted(), 'BTC', { activeIndicators: [] }, NOW);

    expect(changed.entries[0].conflict).toEqual({ fields: [{ element: 'interval' }] });
    expect(rules.held?.(changed.entries[0])).toBe(true);
  });

  /**
   * Ici BTC en 4H ; le compte en 1D, avec un RSI que la fusion a déjà rapporté. Un geste sur ce RSI
   * porte sur ce que l'utilisateur voit : il n'a rien à choisir, et rien ne doit le défaire.
   */
  describe('with an indicator the account brought', () => {
    const rsi: ActiveIndicator = { ...ema, id: 'rsi-a', request: { name: 'rsi', period: 14 } };
    const withRsi = () =>
      watchlist(
        waiting(
          entry(
            chart('BTC', { interval: '4h', activeIndicators: [rsi] }),
            4,
            'write',
            chart('BTC', { interval: '1d', activeIndicators: [rsi] }),
          ),
          { element: 'interval' },
        ),
      );

    it('does not turn a gesture on it into another conflict', () => {
      const hidden = { ...rsi, visible: false };
      const changed = withLocalChange(withRsi(), 'BTC', { activeIndicators: [hidden] }, NOW);

      expect(chartConflictsOf(changed.entries[0]).map(({ field }) => field)).toEqual(['interval']);
    });

    it('does not bring it back with the account’s value once removed here', () => {
      const removed = withLocalChange(withRsi(), 'BTC', { activeIndicators: [] }, NOW);

      const settled = resolveChartConflict(removed, 'BTC', 'account', NOW);

      expect(settled.entries[0]).toMatchObject({
        document: { interval: '1d', layout: { activeIndicators: [] } },
        pending: 'write',
      });
    });
  });

  // Donner au champ la valeur du compte, c'est déjà avoir choisi.
  it('no longer waits once a gesture gives the field the account’s value', () => {
    const changed = withLocalChange(conflicted(), 'BTC', { interval: '1d' }, NOW);

    expect(chartConflictsOf(changed.entries[0])).toEqual([]);
    expect(rules.held?.(changed.entries[0])).toBe(false);
  });

  it('is settled by removing the chart: the removal is what leaves', () => {
    const removed = withLocalRemoval(conflicted(), 'BTC');

    expect(removed.entries[0]).toMatchObject({ pending: 'delete', conflict: null });
    expect(rules.held?.(removed.entries[0])).toBe(false);
  });

  it('leaves a watchlist without a conflict untouched when the chart is removed', () => {
    const plain = watchlist(entry(chart('ETH'), 2, 'none'));

    expect(withLocalRemoval(plain, 'ETH').entries[0]).toMatchObject({ pending: 'delete' });
    expect(withLocalRemoval(plain, 'SOL')).toBe(plain);
  });

  describe('settled by the user', () => {
    it('keeps this device: the chart as it is here, sent at the account’s version', () => {
      const settled = resolveChartConflict(conflicted(), 'BTC', 'device', NOW);

      expect(settled.entries[0]).toEqual(
        entry(
          chart('BTC', { interval: '4h', activeIndicators: [ema], updatedAt: 300 }),
          4,
          'write',
          theirs,
        ),
      );
      expect(rules.held?.(settled.entries[0])).toBe(false);
      expect(settled.journal).toEqual([
        { at: NOW, kind: 'conflict-resolved', name: 'BTC', detail: 'this device’s values kept' },
      ]);
    });

    // Comme `git merge -X theirs` : seul le champ en conflit prend la valeur du compte.
    it('keeps the account: its value for each conflict, and what was done here elsewhere', () => {
      const settled = resolveChartConflict(conflicted(), 'BTC', 'account', NOW);

      expect(settled.entries[0]).toEqual(
        entry(
          chart('BTC', { interval: '1d', activeIndicators: [ema], updatedAt: 300 }),
          4,
          'write',
          theirs,
        ),
      );
      expect(settled.journal).toEqual([
        { at: NOW, kind: 'conflict-resolved', name: 'BTC', detail: 'the account’s values kept' },
      ]);
    });

    // Un seul choix pour le chart : il vaut pour chacun de ses conflits.
    it('settles every conflict of the chart at once', () => {
      const st1 = (visible: boolean) => ({ strategyId: 'st_1', visible });
      const account = chart('BTC', { interval: '1d', strategyRefs: [st1(true)] });
      const list = watchlist(
        waiting(
          entry(chart('BTC', { interval: '4h', strategyRefs: [st1(false)] }), 4, 'write', account),
          { element: 'interval' },
          { element: 'strategy', id: 'st_1' },
        ),
      );

      const settled = resolveChartConflict(list, 'BTC', 'account', NOW);

      expect(settled.entries).toEqual([entry(account, 4, 'none')]);
    });

    it('keeps the account with nothing left to send when the conflict was the only change', () => {
      const alone = watchlist(
        waiting(entry(chart('BTC', { interval: '4h', updatedAt: 300 }), 4, 'write', theirs), {
          element: 'interval',
        }),
      );

      const settled = resolveChartConflict(alone, 'BTC', 'account', NOW);

      expect(settled.entries).toEqual([entry(theirs, 4, 'none')]);
    });

    it('changes nothing when no conflict waits on that pair', () => {
      const list = conflicted();

      expect(resolveChartConflict(list, 'ETH', 'account', NOW)).toBe(list);
      expect(resolveChartConflict(list, 'SOL', 'device', NOW)).toBe(list);
    });
  });
});

describe('the first join', () => {
  const btc = chart('BTC', { interval: '4h' });
  const eth = chart('ETH');
  const sol = chart('SOL', { activeIndicators: [ema] });

  /** Ici : BTC (4H), ETH, SOL avec une EMA — jamais rangés, en attente. */
  const local = () =>
    watchlist(entry(btc, 0, 'write'), entry(eth, 0, 'write'), entry(sol, 0, 'write'));

  it('plans what each pair of this device becomes, and what arrives from the account', () => {
    const plan = planChartJoin(local(), [
      record(chart('BTC', { interval: '1d' }), 3),
      record(chart('ETH', { updatedAt: 999 }), 1),
      record(chart('DOGE'), 2),
      record(chart('AVAX'), 2, '2026-12-15T11:00:00.000Z'),
    ]);

    expect(plan).toEqual({
      local: [
        { coin: 'BTC', outcome: 'differs', here: btc, account: chart('BTC', { interval: '1d' }) },
        { coin: 'ETH', outcome: 'same' },
        { coin: 'SOL', outcome: 'send' },
      ],
      fromAccount: ['DOGE'],
    });
  });

  // Avant toute jonction, aucune suppression ne vise un compte : `withLocalRemoval` efface ce qui n'a
  // jamais été rangé. Une rangée abîmée pourrait en porter une ; elle ne doit rien supprimer.
  it('leaves out a deletion waiting before joining, which aimed at no account', () => {
    const stray = watchlist(entry(btc, 2, 'delete', chart('BTC')), entry(eth, 0, 'write'));
    const records = [record(chart('BTC'), 2)];

    expect(planChartJoin(stray, records)).toEqual({
      local: [{ coin: 'ETH', outcome: 'send' }],
      fromAccount: ['BTC'],
    });
    expect(applyChartJoin(stray, records, SERVICE, NOW).entries).toEqual([
      entry(eth, 0, 'write'),
      entry(chart('BTC'), 2, 'none'),
    ]);
  });

  it('plans a pair the account holds only a trace of as sent', () => {
    const plan = planChartJoin(local(), [record(eth, 4, '2026-12-15T11:00:00.000Z')]);

    expect(plan.local.find((pair) => pair.coin === 'ETH')?.outcome).toBe('send');
  });

  it('plans a pair the account holds from a newer build as kept from the account', () => {
    const newer = { ...chart('ETH'), schemaVersion: 2 } as WatchlistItem;

    const plan = planChartJoin(local(), [record(newer, 1)]);

    expect(plan.local.find((pair) => pair.coin === 'ETH')?.outcome).toBe('account-newer');
  });

  // Envoyer ce que le compte n'a pas ne perd rien. Une paire qui diffère demande un choix, même si
  // le défaut n'enverrait rien : garder un côté perd l'autre.
  it('asks nothing, sends included, unless a pair differs', () => {
    const plan = (outcomes: string[]) => ({
      local: outcomes.map((outcome, i) => ({ coin: `C${i}`, outcome })),
      fromAccount: ['DOGE'],
    });

    expect(chartJoinAsksNothing(plan([]) as never)).toBe(true);
    expect(chartJoinAsksNothing(plan(['same', 'account-newer']) as never)).toBe(true);
    expect(chartJoinAsksNothing(plan(['send', 'same', 'send']) as never)).toBe(true);
    expect(chartJoinAsksNothing(plan(['send', 'differs']) as never)).toBe(false);
  });

  describe('applied', () => {
    const records = () => [
      record(chart('BTC', { interval: '1d' }), 3),
      record(chart('ETH', { updatedAt: 999 }), 1),
      record(chart('DOGE'), 2),
    ];

    it('keeps the account’s configuration of a pair that differs, unless this device is chosen', () => {
      const byDefault = applyChartJoin(local(), records(), SERVICE, NOW);
      const deviceChosen = applyChartJoin(
        local(),
        records(),
        SERVICE,
        NOW,
        new Map([['BTC', 'device']]),
      );

      expect(byDefault.entries[0]).toEqual(entry(chart('BTC', { interval: '1d' }), 3, 'none'));
      expect(deviceChosen.entries[0]).toEqual(
        entry(btc, 3, 'write', chart('BTC', { interval: '1d' })),
      );
    });

    it('takes the account’s chart of a pair already there, sends the others, brings the rest', () => {
      const joined = applyChartJoin(local(), records(), SERVICE, NOW);

      expect(joined.entries.slice(1)).toEqual([
        entry(chart('ETH', { updatedAt: 999 }), 1, 'none'),
        entry(sol, 0, 'write'),
        entry(chart('DOGE'), 2, 'none'),
      ]);
      expect(joined.account).toEqual({ serviceUrl: SERVICE, joinedAt: NOW, lastSyncedAt: null });
    });

    it('writes a chart over the trace the account holds, at the trace’s version', () => {
      const trace = record(
        chart('ETH', { activeIndicators: [ema] }),
        4,
        '2026-12-15T11:00:00.000Z',
      );

      const joined = applyChartJoin(local(), [trace], SERVICE, NOW);

      expect(joined.entries[1]).toEqual(
        entry(eth, 4, 'write', chart('ETH', { activeIndicators: [ema] })),
      );
    });

    it('says in the journal what joining did', () => {
      const joined = applyChartJoin(local(), records(), SERVICE, NOW, new Map([['BTC', 'device']]));

      expect(joined.journal).toEqual([
        {
          at: NOW,
          kind: 'joined',
          name: SERVICE,
          detail: '1 to send, 1 already there, 1 kept from this device',
        },
        { at: NOW, kind: 'added-from-account', name: 'DOGE' },
      ]);
    });

    it('names the pairs whose account configuration was chosen', () => {
      const joined = applyChartJoin(local(), records(), SERVICE, NOW);

      expect(joined.journal[0].detail).toBe('1 to send, 1 already there, 1 taken from the account');
      expect(joined.journal[1]).toEqual({
        at: NOW,
        kind: 'updated-from-account',
        name: 'BTC',
        detail: 'the account’s configuration chosen when joining',
      });
    });

    it('keeps a chart the account holds from a newer build, and says so', () => {
      const newer = { ...chart('BTC'), schemaVersion: 2 } as WatchlistItem;

      const joined = applyChartJoin(
        local(),
        [record(newer, 3)],
        SERVICE,
        NOW,
        new Map([['BTC', 'device']]),
      );

      expect(joined.entries[0]).toEqual(entry(newer, 3, 'none'));
      expect(joined.journal[1]).toMatchObject({ kind: 'updated-from-account', name: 'BTC' });
    });
  });
});

describe('a chart open while a pass writes', () => {
  const rules = chartRules();
  const rsi: ActiveIndicator = {
    id: 'rsi-b',
    request: { name: 'rsi', period: 14 },
    visible: true,
    color: '#7E57C2',
  };
  const open = new Set(['BTC']);
  const btc = chart('BTC', { activeIndicators: [ema] });

  // Le cas qui l'a fait décider : la page réécrit sa liste au geste suivant, sans le RSI.
  it('keeps what the page read when the account brings a newer version', () => {
    const before = watchlist(entry(btc, 1, 'none'), entry(chart('ETH'), 1, 'none'));
    const theirs = chart('BTC', { activeIndicators: [ema, rsi] });
    const ethThere = chart('ETH', { interval: '4h' });

    const after = keepOpenCharts(
      before,
      applyPull(before, [record(theirs, 2), record(ethThere, 2)], rules, NOW).collection,
      open,
    );

    expect(after.entries).toEqual([entry(btc, 1, 'none'), entry(ethThere, 2, 'none')]);
  });

  it('is brought by the next read once closed, which says so', () => {
    const before = watchlist(entry(btc, 1, 'none'));
    const theirs = chart('BTC', { activeIndicators: [ema, rsi] });
    const pulled = applyPull(before, [record(theirs, 2)], rules, NOW).collection;

    const whileOpen = keepOpenCharts(before, pulled, open);
    const once = applyPull(whileOpen, [record(theirs, 2)], rules, NOW).collection;

    expect(whileOpen.journal).toEqual([]);
    expect(once.entries).toEqual([entry(theirs, 2, 'none')]);
    expect(once.journal.map((event) => [event.kind, event.name])).toEqual([
      ['updated-from-account', 'BTC'],
    ]);
  });

  it('keeps an open chart removed on another device, where it was', () => {
    const before = watchlist(entry(chart('ETH'), 1, 'none'), entry(btc, 1, 'none'));
    const pulled = applyPull(
      before,
      [record(chart('ETH'), 1), record(btc, 2, '2026-12-21T10:00:00.000Z')],
      rules,
      NOW,
    ).collection;

    expect(keepOpenCharts(before, pulled, open).entries).toEqual(before.entries);
  });

  // Ouvert depuis une paire du bot, hors watchlist : un geste écrirait la page sur le chart du compte.
  it('does not bring an open chart the watchlist did not hold', () => {
    const before = watchlist(entry(chart('ETH'), 1, 'none'));
    const pulled = applyPull(
      before,
      [record(chart('ETH'), 1), record(btc, 3)],
      rules,
      NOW,
    ).collection;

    const after = keepOpenCharts(before, pulled, open);

    expect(after.entries).toEqual(before.entries);
    expect(after.journal).toEqual([]);
  });

  it('keeps it unmerged after a refused write, waiting for the next pass', () => {
    const here = chart('BTC', { activeIndicators: [ema], interval: '4h' });
    const before = watchlist(entry(here, 1, 'write', btc));
    const theirs = chart('BTC', { activeIndicators: [ema, rsi] });

    const after = keepOpenCharts(
      before,
      applyConflict(before, 'BTC', record(theirs, 2), rules, NOW),
      open,
    );

    expect(after.entries).toEqual(before.entries);
  });

  // Rien dans ce que la page tient n'a changé : ni à protéger, ni à taire.
  it('lets a write the account accepted move the version on', () => {
    const before = watchlist(entry(btc, 1, 'write', chart('BTC')));
    const written = {
      ...before,
      entries: [entry(btc, 2, 'none')],
    };

    expect(keepOpenCharts(before, written, open)).toBe(written);
  });

  it('leaves every chart that is not open to the pass, and the journal with it', () => {
    const before = watchlist(entry(btc, 1, 'none'), entry(chart('ETH'), 1, 'none'));
    const theirs = chart('BTC', { activeIndicators: [ema, rsi] });
    const pulled = applyPull(
      before,
      [record(theirs, 2), record(chart('ETH', { interval: '1d' }), 2)],
      rules,
      NOW,
    ).collection;

    expect(keepOpenCharts(before, pulled, new Set())).toBe(pulled);
    expect(keepOpenCharts(before, pulled, new Set(['SOL']))).toBe(pulled);
    expect(
      keepOpenCharts(before, pulled, open).journal.map((event) => [event.kind, event.name]),
    ).toEqual([['updated-from-account', 'ETH']]);
  });

  // Le journal est borné : ce qui en tombe par le début n'est pas ce qu'un passage a ajouté.
  it('removes from a full journal only what the pass added about the open chart', () => {
    const old = Array.from({ length: 50 }, (_, i) => ({
      at: i,
      kind: 'merged' as const,
      name: i % 2 === 0 ? 'BTC' : 'ETH',
    }));
    const before = { ...watchlist(entry(btc, 1, 'none')), journal: old };
    const theirs = chart('BTC', { activeIndicators: [ema, rsi] });
    const pulled = applyPull(before, [record(theirs, 2)], rules, NOW).collection;

    const after = keepOpenCharts(before, pulled, open);

    expect(pulled.journal).toHaveLength(50);
    expect(after.journal).toEqual(old.slice(1));
  });
});

describe('what the account refuses', () => {
  it('reads the codes of the account, never its words', () => {
    const refusal = (status: number, error: object) => new HttpErrorResponse({ status, error });

    expect(chartFailureOf(refusal(409, { code: 'CHART_LAYOUTS_FULL', message: 'full' }))).toEqual({
      kind: 'full',
      message: 'full',
    });
    expect(chartFailureOf(refusal(400, { code: 'INVALID_CHART_LAYOUT', message: 'bad' }))).toEqual({
      kind: 'rejected',
      message: 'bad',
    });
    expect(chartFailureOf(refusal(409, { code: 'STALE_VERSION', current: null }))).toEqual({
      kind: 'conflict',
      current: null,
    });
    expect(chartFailureOf(refusal(400, { code: 'INVALID_STRATEGY', message: 'x' }))).toMatchObject({
      kind: 'failed',
    });
  });
});
