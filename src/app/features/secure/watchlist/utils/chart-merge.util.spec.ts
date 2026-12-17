import type { ActiveIndicator } from '@shared/components/indicator-picker/models/indicator.model';
import {
  WATCHLIST_ITEM_SCHEMA_VERSION,
  type ExpressionRef,
  type StrategyRef,
  type WatchlistItem,
} from '../models/watchlist-item.model';
import {
  conflictsAmong,
  describeMergeNote,
  mergeChart,
  type MergedChart,
  type MergeNote,
} from './chart-merge.util';

/**
 * La fusion de deux versions d'un chart contre la dernière version commune. Chaque ligne du tableau
 * « Les conflits : fusion élément par élément » de `docs/watchlist/account-sync.md` y est un test.
 */

function indicator(
  id: string,
  period: number,
  extra: Partial<ActiveIndicator> = {},
): ActiveIndicator {
  return {
    id,
    request: { name: 'ema', period },
    visible: true,
    color: '#2962FF',
    ...extra,
  };
}

const ema21 = indicator('ema-a', 21);
const rsi14: ActiveIndicator = {
  id: 'rsi-a',
  request: { name: 'rsi', period: 14 },
  visible: true,
  color: '#7E57C2',
};

function chart(
  extra: Partial<Omit<WatchlistItem, 'layout'>> & {
    activeIndicators?: ActiveIndicator[];
    strategyRefs?: StrategyRef[];
    expressionRefs?: ExpressionRef[];
  } = {},
): WatchlistItem {
  const { activeIndicators = [], strategyRefs = [], expressionRefs = [], ...envelope } = extra;
  return {
    coin: 'BTC',
    interval: '1h',
    addedAt: 100,
    updatedAt: 100,
    schemaVersion: WATCHLIST_ITEM_SCHEMA_VERSION,
    ...envelope,
    layout: { activeIndicators, strategyRefs, expressionRefs },
  };
}

const NO_NAMES = () => undefined;

/**
 * Une fusion sans conflit. Le côté préféré n'y change rien : elle est vérifiée identique dans les
 * deux sens, et rendue.
 */
function merge(
  reference: WatchlistItem | null,
  here: WatchlistItem,
  account: WatchlistItem,
): MergedChart {
  const device = mergeChart(reference, here, account, 'device');
  expect(mergeChart(reference, here, account, 'account')).toEqual(device);
  return device;
}

describe('mergeChart', () => {
  describe('a field changed on one side only', () => {
    it('keeps the interval changed here', () => {
      const merged = merge(chart(), chart({ interval: '4h' }), chart());

      expect(merged.document.interval).toBe('4h');
      expect(merged.notes).toEqual([]);
    });

    it('keeps the interval changed elsewhere', () => {
      const merged = merge(chart(), chart(), chart({ interval: '1d' }));

      expect(merged.document.interval).toBe('1d');
      expect(merged.notes).toEqual([]);
    });

    it('keeps the settings of an indicator changed here, and its visibility changed elsewhere', () => {
      const merged = merge(
        chart({ activeIndicators: [ema21] }),
        chart({ activeIndicators: [{ ...ema21, color: '#FF9800' }] }),
        chart({ activeIndicators: [{ ...ema21, visible: false }] }),
      );

      expect(merged.document.layout.activeIndicators).toEqual([
        { ...ema21, color: '#FF9800', visible: false },
      ]);
      expect(merged.notes).toEqual([]);
    });

    // L'exemple du document : les deux changements sont gardés.
    it('keeps an RSI hidden here and set to 21 elsewhere', () => {
      const merged = merge(
        chart({ activeIndicators: [rsi14] }),
        chart({ activeIndicators: [{ ...rsi14, visible: false }] }),
        chart({ activeIndicators: [{ ...rsi14, request: { name: 'rsi', period: 21 } }] }),
      );

      expect(merged.document.layout.activeIndicators).toEqual([
        { ...rsi14, request: { name: 'rsi', period: 21 }, visible: false },
      ]);
      expect(merged.notes).toEqual([]);
    });

    it('keeps the visibility of a strategy and of an expression changed on either side', () => {
      const strategy = { strategyId: 'st_1', visible: true };
      const expression = { id: 'exp_1', visible: true };

      const merged = merge(
        chart({ strategyRefs: [strategy], expressionRefs: [expression] }),
        chart({ strategyRefs: [{ ...strategy, visible: false }], expressionRefs: [expression] }),
        chart({ strategyRefs: [strategy], expressionRefs: [{ ...expression, visible: false }] }),
      );

      expect(merged.document.layout.strategyRefs).toEqual([{ strategyId: 'st_1', visible: false }]);
      expect(merged.document.layout.expressionRefs).toEqual([{ id: 'exp_1', visible: false }]);
      expect(merged.notes).toEqual([]);
    });
  });

  it('keeps a field changed on both sides the same way, without a note', () => {
    const merged = merge(
      chart({ activeIndicators: [ema21] }),
      chart({ interval: '4h', activeIndicators: [{ ...ema21, visible: false }] }),
      chart({ interval: '4h', activeIndicators: [{ ...ema21, visible: false }] }),
    );

    expect(merged.document.interval).toBe('4h');
    expect(merged.document.layout.activeIndicators).toEqual([{ ...ema21, visible: false }]);
    expect(merged.notes).toEqual([]);
  });

  describe('the same field changed on both sides differently', () => {
    // Un conflit : la fusion ne choisit pas. Elle prend le côté qu'on lui dit de préférer, et
    // nomme le conflit avec ses deux valeurs — les mêmes notes, quel que soit le côté.
    it('takes the interval of the preferred side, and names both values', () => {
      const here = chart({ interval: '4h' });
      const account = chart({ interval: '1d' });

      const preferHere = mergeChart(chart(), here, account, 'device');
      const preferAccount = mergeChart(chart(), here, account, 'account');

      expect(preferHere.document.interval).toBe('4h');
      expect(preferAccount.document.interval).toBe('1d');
      expect(preferHere.notes).toEqual<MergeNote[]>([
        {
          kind: 'changed-on-both',
          element: { kind: 'interval' },
          field: 'interval',
          here: '4h',
          account: '1d',
        },
      ]);
      expect(preferAccount.notes).toEqual(preferHere.notes);
    });

    // Seul le champ en conflit dépend du côté préféré : la visibilité, changée ici seulement, reste.
    it('takes the settings of the preferred side, and keeps the visibility changed here', () => {
      const here = chart({ activeIndicators: [{ ...ema21, color: '#FF9800', visible: false }] });
      const account = chart({ activeIndicators: [{ ...ema21, color: '#00BCD4' }] });

      const preferHere = mergeChart(chart({ activeIndicators: [ema21] }), here, account, 'device');
      const preferAccount = mergeChart(
        chart({ activeIndicators: [ema21] }),
        here,
        account,
        'account',
      );

      expect(preferHere.document.layout.activeIndicators).toEqual([
        { ...ema21, color: '#FF9800', visible: false },
      ]);
      expect(preferAccount.document.layout.activeIndicators).toEqual([
        { ...ema21, color: '#00BCD4', visible: false },
      ]);
      expect(preferHere.notes).toEqual<MergeNote[]>([
        {
          kind: 'changed-on-both',
          element: { kind: 'indicator', label: 'EMA 21' },
          field: 'settings',
          here: { id: 'ema-a', request: { name: 'ema', period: 21 }, color: '#FF9800' },
          account: { id: 'ema-a', request: { name: 'ema', period: 21 }, color: '#00BCD4' },
        },
      ]);
    });

    it('names a visibility changed on both sides differently', () => {
      const merged = mergeChart(
        chart({ strategyRefs: [{ strategyId: 'st_1', visible: true }] }),
        chart({ strategyRefs: [{ strategyId: 'st_1', visible: false }], interval: '4h' }),
        chart({ strategyRefs: [{ strategyId: 'st_1', visible: false }], interval: '1d' }),
        'account',
      );

      // La visibilité, changée à l'identique, n'est pas un conflit ; l'intervalle, si.
      expect(conflictsAmong(merged.notes).map((note) => note.field)).toEqual(['interval']);
    });
  });

  // Deux EMA 21 ajoutées de part et d'autre font deux indicateurs : leurs `id` diffèrent.
  it('keeps both elements added on each side', () => {
    const here = indicator('ema-here', 21);
    const elsewhere = indicator('ema-elsewhere', 21);

    const merged = merge(
      chart(),
      chart({ activeIndicators: [here] }),
      chart({ activeIndicators: [elsewhere] }),
    );

    expect(merged.document.layout.activeIndicators).toEqual([elsewhere, here]);
    expect(merged.notes).toEqual([]);
  });

  describe('an element removed on one side', () => {
    it('removes it when it is intact on the other side', () => {
      const removedHere = merge(
        chart({ activeIndicators: [ema21, rsi14] }),
        chart({ activeIndicators: [rsi14] }),
        chart({ activeIndicators: [ema21, rsi14] }),
      );
      const removedElsewhere = merge(
        chart({ strategyRefs: [{ strategyId: 'st_1', visible: true }] }),
        chart({ strategyRefs: [{ strategyId: 'st_1', visible: true }] }),
        chart(),
      );

      expect(removedHere.document.layout.activeIndicators).toEqual([rsi14]);
      expect(removedElsewhere.document.layout.strategyRefs).toEqual([]);
      expect([...removedHere.notes, ...removedElsewhere.notes]).toEqual([]);
    });

    it('keeps it, changed, when the account changed what was removed here', () => {
      const merged = merge(
        chart({ activeIndicators: [ema21] }),
        chart(),
        chart({ activeIndicators: [{ ...ema21, visible: false }] }),
      );

      expect(merged.document.layout.activeIndicators).toEqual([{ ...ema21, visible: false }]);
      expect(merged.notes).toEqual<MergeNote[]>([
        {
          kind: 'removed-here-changed-elsewhere',
          element: { kind: 'indicator', label: 'EMA 21' },
        },
      ]);
    });

    it('keeps it, changed, when this device changed what was removed elsewhere', () => {
      const merged = merge(
        chart({ expressionRefs: [{ id: 'exp_1', visible: true }] }),
        chart({ expressionRefs: [{ id: 'exp_1', visible: false }] }),
        chart(),
      );

      expect(merged.document.layout.expressionRefs).toEqual([{ id: 'exp_1', visible: false }]);
      expect(merged.notes).toEqual<MergeNote[]>([
        { kind: 'removed-elsewhere-changed-here', element: { kind: 'expression', id: 'exp_1' } },
      ]);
    });

    it('removes it when both sides removed it', () => {
      const merged = merge(chart({ activeIndicators: [ema21] }), chart(), chart());

      expect(merged.document.layout.activeIndicators).toEqual([]);
    });
  });

  // L'ordre des indicateurs est celui du compte ; ce qui n'existe qu'ici s'ajoute à la fin.
  it('orders the elements as the account does, then those of this device only, in its order', () => {
    const a = indicator('a', 9);
    const b = indicator('b', 21);
    const c = indicator('c', 50);
    const d = indicator('d', 100);

    const merged = merge(
      chart({ activeIndicators: [a, b] }),
      chart({ activeIndicators: [d, a, b, c] }),
      chart({ activeIndicators: [b, a] }),
    );

    expect(merged.document.layout.activeIndicators.map((item) => item.id)).toEqual([
      'b',
      'a',
      'd',
      'c',
    ]);
  });

  describe('without a common version', () => {
    // Deux appareils ont ajouté BTC sans s'être vus : tout est « ajouté de chaque côté ».
    it('keeps every element of both sides, and names each field that differs', () => {
      const here = chart({
        interval: '4h',
        activeIndicators: [indicator('ema-here', 21)],
        strategyRefs: [{ strategyId: 'st_1', visible: true }],
      });
      const account = chart({
        interval: '1d',
        activeIndicators: [rsi14],
        strategyRefs: [{ strategyId: 'st_1', visible: false }],
      });

      const preferHere = mergeChart(null, here, account, 'device');
      const preferAccount = mergeChart(null, here, account, 'account');

      expect(preferHere.document).toMatchObject({
        interval: '4h',
        layout: {
          activeIndicators: [rsi14, indicator('ema-here', 21)],
          strategyRefs: [{ strategyId: 'st_1', visible: true }],
        },
      });
      expect(preferAccount.document).toMatchObject({
        interval: '1d',
        layout: {
          activeIndicators: [rsi14, indicator('ema-here', 21)],
          strategyRefs: [{ strategyId: 'st_1', visible: false }],
        },
      });
      expect(conflictsAmong(preferHere.notes).map((note) => note.field)).toEqual([
        'interval',
        'visible',
      ]);
    });

    // Ce build ne sait pas ce qui est commun dans un chart qu'il ne lit pas.
    it('treats a common version saved by a newer build as no common version', () => {
      const newer = { ...chart({ activeIndicators: [ema21] }), schemaVersion: 2 };

      const merged = merge(newer, chart(), chart({ activeIndicators: [ema21] }));

      // Avec la référence, l'EMA aurait été « retirée ici, intacte ailleurs », donc retirée.
      expect(merged.document.layout.activeIndicators).toEqual([ema21]);
    });
  });

  it('takes the envelope of the account and the later of the two modification dates', () => {
    const merged = merge(
      chart(),
      chart({ addedAt: 50, updatedAt: 900 }),
      chart({ addedAt: 70, updatedAt: 800 }),
    );

    expect(merged.document).toMatchObject({ coin: 'BTC', addedAt: 70, updatedAt: 900 });
    expect(Object.keys(merged.document).sort()).toEqual([
      'addedAt',
      'coin',
      'interval',
      'layout',
      'schemaVersion',
      'updatedAt',
    ]);
  });

  // La fusionner perdrait ce que ce build ignore : l'appelant en décide avant.
  it.each([
    ['here', { schemaVersion: 2 }, {}],
    ['on the account', {}, { interval: '2w' }],
  ])('refuses a side saved by a newer build (%s)', (_side, mine, theirs) => {
    expect(() =>
      mergeChart(
        chart(),
        { ...chart(), ...mine } as WatchlistItem,
        { ...chart(), ...theirs } as WatchlistItem,
        'device',
      ),
    ).toThrow(/newer version of the app/);
  });
});

describe('describeMergeNote', () => {
  const ema = { kind: 'indicator', label: 'EMA 21' } as const;

  it('names both intervals of a conflict, with the labels of the screen', () => {
    expect(
      describeMergeNote(
        {
          kind: 'changed-on-both',
          element: { kind: 'interval' },
          field: 'interval',
          here: '4h',
          account: '1d',
        },
        NO_NAMES,
      ),
    ).toBe('interval: 4H here, 1D on the account');
  });

  it('names both visibilities of a conflict, and a conflict on the settings', () => {
    expect(
      describeMergeNote(
        { kind: 'changed-on-both', element: ema, field: 'visible', here: true, account: false },
        NO_NAMES,
      ),
    ).toBe('EMA 21: shown here, hidden on the account');
    expect(
      describeMergeNote(
        { kind: 'changed-on-both', element: ema, field: 'settings', here: {}, account: {} },
        NO_NAMES,
      ),
    ).toBe('EMA 21: settings changed here and on the account');
  });

  it('says what was kept although removed on one side', () => {
    expect(
      describeMergeNote({ kind: 'removed-here-changed-elsewhere', element: ema }, NO_NAMES),
    ).toBe('EMA 21 removed here but changed on another device: kept');
    expect(
      describeMergeNote(
        { kind: 'removed-elsewhere-changed-here', element: { kind: 'expression', id: 'exp_1' } },
        NO_NAMES,
      ),
    ).toBe('expression exp_1 removed on another device but changed here: kept');
  });

  it('names a strategy by its name, or by its id when the library does not know it', () => {
    const note: MergeNote = {
      kind: 'removed-here-changed-elsewhere',
      element: { kind: 'strategy', strategyId: 'st_1' },
    };

    expect(describeMergeNote(note, (id) => (id === 'st_1' ? 'Breakout' : undefined))).toBe(
      'strategy “Breakout” removed here but changed on another device: kept',
    );
    expect(describeMergeNote(note, NO_NAMES)).toBe(
      'strategy “st_1” removed here but changed on another device: kept',
    );
  });
});
