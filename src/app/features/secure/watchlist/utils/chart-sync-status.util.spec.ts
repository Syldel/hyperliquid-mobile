import type { SyncPhase } from '@sync/sync-pass.util';
import {
  WATCHLIST_ITEM_SCHEMA_VERSION,
  type WatchlistItem,
  type WatchlistLayout,
} from '../models/watchlist-item.model';
import {
  chartMarksOf,
  chartSyncViewOf,
  conflictLinesOf,
  describeChartSetup,
  describeJoinRest,
  type ChartSyncInput,
} from './chart-sync-status.util';
import type { ChartJoinPlan } from './chart-sync.util';
import {
  emptyWalletWatchlist,
  type WalletWatchlist,
  type WatchlistEntry,
} from './watchlist-store.util';

/**
 * Ce que la watchlist dit de sa synchronisation. Décidé le 2026-12-21 : la ligne d'état n'apparaît
 * que lorsqu'il faut agir ; le reste du temps, l'icône de l'en-tête et le journal le disent.
 */

const NOW = new Date(2026, 11, 21, 14, 30).getTime();
const EARLIER_TODAY = new Date(2026, 11, 21, 14, 3).getTime();
const SERVICE = 'http://localhost:3010';

function chart(
  coin: string,
  extra: Partial<Omit<WatchlistItem, 'layout'>> & Partial<WatchlistLayout> = {},
): WatchlistItem {
  const { activeIndicators = [], strategyRefs = [], expressionRefs = [], ...envelope } = extra;
  return {
    coin,
    interval: '1h',
    addedAt: 100,
    updatedAt: EARLIER_TODAY,
    schemaVersion: WATCHLIST_ITEM_SCHEMA_VERSION,
    ...envelope,
    layout: { activeIndicators, strategyRefs, expressionRefs },
  };
}

const synced = (coin: string): WatchlistEntry => ({
  document: chart(coin),
  base: 2,
  pending: 'none',
  baseDocument: chart(coin),
  conflict: null,
});
const notSent = (coin: string): WatchlistEntry => ({
  ...synced(coin),
  document: chart(coin, { interval: '4h' }),
  pending: 'write',
});
/** Un vrai conflit : l'intervalle passé à 4H ici et à 1D sur le compte, depuis 1H. */
const conflicted = (coin: string): WatchlistEntry => ({
  document: chart(coin, { interval: '4h' }),
  base: 3,
  pending: 'write',
  baseDocument: chart(coin, { interval: '1d' }),
  conflict: { fields: [{ element: 'interval' }] },
});

function joined(...entries: WatchlistEntry[]): WalletWatchlist {
  return {
    ...emptyWalletWatchlist(),
    entries,
    account: { serviceUrl: SERVICE, joinedAt: 1, lastSyncedAt: EARLIER_TODAY },
  };
}

function view(input: Partial<ChartSyncInput> = {}) {
  return chartSyncViewOf({
    loggedIn: true,
    watchlist: joined(synced('BTC')),
    phase: { kind: 'idle' },
    problems: new Map(),
    missing: [],
    now: NOW,
    ...input,
  });
}

const joinNeeded = (...differing: string[]): SyncPhase<ChartJoinPlan> => ({
  kind: 'join-needed',
  plan: {
    local: [
      { coin: 'SOL', outcome: 'send' },
      ...differing.map((coin) => ({
        coin,
        outcome: 'differs' as const,
        here: chart(coin, { interval: '4h' }),
        account: chart(coin, { interval: '1d' }),
      })),
    ],
    fromAccount: [],
  },
});

describe('chartSyncViewOf, when nothing asks for action', () => {
  // Le cas courant : un appareil, un jeton d'une heure. Rien à faire, rien ne s'affiche.
  it('shows no line for charts waiting for a session, and says so on the icon', () => {
    const result = view({ loggedIn: false, watchlist: joined(notSent('BTC'), notSent('ETH')) });

    expect(result).toEqual({
      line: null,
      icon: 'not-sent',
      summary: '2 charts not on your account yet: sign in to send them.',
    });
  });

  it('says what waits to be sent with a session', () => {
    expect(view({ watchlist: joined(notSent('BTC')) })).toEqual({
      line: null,
      icon: 'not-sent',
      summary: '1 chart not sent yet.',
    });
  });

  it('says when the watchlist was last synced, and what is new in the log', () => {
    const watchlist = {
      ...joined(synced('BTC')),
      journal: [{ at: EARLIER_TODAY, kind: 'added-from-account' as const, name: 'BTC' }],
    };

    expect(view({ watchlist, phase: { kind: 'synced', at: EARLIER_TODAY } })).toEqual({
      line: null,
      icon: 'synced',
      summary: 'Synced at 14:03. 1 new entry.',
    });
  });

  // `sent` n'a rien relu : ce qui est ici est sur le compte, rien de plus.
  it('says a pass that only sent as sent, not as synced', () => {
    expect(view({ phase: { kind: 'sent', at: EARLIER_TODAY } }).summary).toBe(
      'Sent to your account at 14:03.',
    );
  });

  it('says when it last synced without a session', () => {
    expect(view({ loggedIn: false }).summary).toBe('Last synced at 14:03.');
  });

  it('says a watchlist that has not joined the account yet is on this device only', () => {
    const local = { ...emptyWalletWatchlist(), entries: [notSent('BTC')] };

    expect(view({ loggedIn: false, watchlist: local })).toEqual({
      line: null,
      icon: 'local',
      summary: 'On this device only: sign in to keep it on your account.',
    });
    expect(view({ watchlist: emptyWalletWatchlist() }).summary).toBe(
      'Not linked to your account yet.',
    );
  });

  it('says a pass is running', () => {
    expect(view({ phase: { kind: 'syncing' } })).toMatchObject({ line: null, icon: 'syncing' });
  });
});

describe('chartSyncViewOf, when something asks for action', () => {
  it('asks to choose when a pair differs at the first join, naming it', () => {
    expect(view({ phase: joinNeeded('BTC') })).toEqual({
      line: {
        text: 'BTC differs on your account: choose which to keep.',
        tone: 'warning',
        action: { kind: 'review-join' },
      },
      icon: 'attention',
      summary: 'BTC differs on your account: choose which to keep.',
    });
    expect(view({ phase: joinNeeded('BTC', 'xyz:BRENTOIL', 'ETH') }).line?.text).toBe(
      'BTC, xyz:BRENTOIL and 1 more differ on your account: choose which to keep.',
    );
  });

  it('asks to sign in again when the account refused the session', () => {
    expect(view({ phase: { kind: 'signed-out' } }).line).toEqual({
      text: 'The account refused the session: sign in again.',
      tone: 'warning',
      action: { kind: 'sign-in' },
    });
  });

  it('says a failure, and offers to retry', () => {
    expect(
      view({ phase: { kind: 'failed', message: 'The user service did not answer.' } }).line,
    ).toEqual({
      text: 'Sync failed: The user service did not answer.',
      tone: 'danger',
      action: { kind: 'retry' },
    });
  });

  it('opens the chart where a conflict waits, even without a session', () => {
    const watchlist = joined(synced('ETH'), conflicted('BTC'), conflicted('SOL'));

    expect(view({ loggedIn: false, watchlist }).line).toEqual({
      text: 'BTC and SOL changed here and on another device: they wait for your choice.',
      tone: 'warning',
      action: { kind: 'open-chart', coin: 'BTC' },
    });
  });

  it('asks about charts synced before and gone from the account', () => {
    expect(view({ missing: [chart('BTC')] }).line).toEqual({
      text: 'BTC was synced before and is no longer on your account.',
      tone: 'warning',
      action: { kind: 'review-missing' },
    });
  });

  it('names a chart the account refused, with the reason', () => {
    const problems = new Map([
      ['BTC', 'The account holds too many charts.'],
      ['ETH', 'The account holds too many charts.'],
    ]);

    expect(view({ problems }).line).toEqual({
      text: 'BTC and ETH could not be sent: The account holds too many charts.',
      tone: 'warning',
      action: { kind: 'retry' },
    });
  });

  // Sans session, la phase et les refus décrivent le dernier passage : « Retry » n'y ferait rien.
  it('shows only conflicts without a session', () => {
    expect(
      view({
        loggedIn: false,
        phase: { kind: 'failed', message: 'offline' },
        problems: new Map([['BTC', 'refused']]),
        missing: [chart('ETH')],
      }).line,
    ).toBeNull();
  });

  // Une jonction en attente bloque tout envoi, conflit compris : elle passe avant.
  it('puts what blocks every send first', () => {
    const watchlist = joined(conflicted('BTC'));

    expect(view({ watchlist, phase: joinNeeded('ETH') }).line?.action).toEqual({
      kind: 'review-join',
    });
    expect(view({ watchlist, phase: { kind: 'failed', message: 'offline' } }).line?.action).toEqual(
      { kind: 'retry' },
    );
    expect(
      view({ watchlist, missing: [chart('ETH')], problems: new Map([['SOL', 'refused']]) }).line
        ?.action,
    ).toEqual({ kind: 'open-chart', coin: 'BTC' });
    expect(
      view({ missing: [chart('ETH')], problems: new Map([['SOL', 'refused']]) }).line?.action,
    ).toEqual({ kind: 'review-missing' });
  });
});

describe('chartMarksOf', () => {
  it('marks each card by what it waits for, the gravest first', () => {
    const watchlist = joined(
      synced('ETH'),
      notSent('BTC'),
      notSent('SOL'),
      conflicted('xyz:BRENTOIL'),
    );

    expect(chartMarksOf(watchlist, new Map([['SOL', 'refused']]))).toEqual(
      new Map([
        ['BTC', 'not-sent'],
        ['SOL', 'refused'],
        ['xyz:BRENTOIL', 'conflict'],
      ]),
    );
  });

  // Un conflit se tranche dans son chart : il passe avant un refus resté du passage précédent.
  it('marks a conflict over a refusal of the same pair', () => {
    expect(chartMarksOf(joined(conflicted('BTC')), new Map([['BTC', 'refused']]))).toEqual(
      new Map([['BTC', 'conflict']]),
    );
  });

  // Avant la jonction, tout est sur l'appareil seulement : l'icône le dit, une marque par carte
  // ne dirait rien de plus.
  it('marks nothing before the watchlist joins the account', () => {
    const local = { ...emptyWalletWatchlist(), entries: [notSent('BTC')] };

    expect(chartMarksOf(local, new Map())).toEqual(new Map());
  });

  it('does not mark a removal waiting to be sent, which has no card', () => {
    const removed = { ...synced('BTC'), pending: 'delete' as const };

    expect(chartMarksOf(joined(removed), new Map())).toEqual(new Map());
  });
});

describe('describeChartSetup', () => {
  it('sums up a chart in one line, with when it changed', () => {
    const btc = chart('BTC', {
      interval: '4h',
      activeIndicators: [
        { id: 'a', request: { name: 'ema', period: 21 }, visible: true, color: '#000' },
        { id: 'b', request: { name: 'rsi', period: 14 }, visible: true, color: '#000' },
      ],
      strategyRefs: [{ strategyId: 'st_a', visible: true }],
      updatedAt: new Date(2026, 11, 19, 9, 5).getTime(),
    });

    expect(describeChartSetup(btc, NOW)).toBe(
      '4H · 2 indicators · 1 strategy, changed on 12-19 at 09:05',
    );
    expect(describeChartSetup(chart('ETH'), NOW)).toBe('1H · no indicators, changed at 14:03');
  });
});

describe('describeJoinRest', () => {
  it('says in one sentence what the join sends, finds and brings besides the choices', () => {
    expect(
      describeJoinRest({
        local: [
          { coin: 'BTC', outcome: 'send' },
          { coin: 'ETH', outcome: 'same' },
          { coin: 'SOL', outcome: 'send' },
          { coin: 'AVAX', outcome: 'account-newer' },
        ],
        fromAccount: ['DOGE'],
      }),
    ).toBe(
      'Also: 2 charts will be sent to your account; 1 is already there; 1 chart saved by a newer version of the app will be taken from your account; 1 chart from your account will be added here.',
    );
  });

  it('says nothing when only differing pairs are left', () => {
    const plan = joinNeeded('BTC');
    if (plan.kind !== 'join-needed') throw new Error('unreachable');

    expect(describeJoinRest({ ...plan.plan, local: plan.plan.local.slice(1) })).toBeNull();
  });
});

/** Le bandeau du chart : ce qui attend un choix, en toutes lettres. */
describe('conflictLinesOf', () => {
  const none = () => undefined;

  it('names each conflict of this chart with its two values, and none of another', () => {
    const watchlist = joined(synced('ETH'), {
      document: chart('BTC', {
        interval: '4h',
        strategyRefs: [{ strategyId: 'st_1', visible: false }],
        expressionRefs: [{ id: 'exp_1', visible: true }],
      }),
      base: 3,
      pending: 'write',
      baseDocument: chart('BTC', {
        interval: '1d',
        strategyRefs: [{ strategyId: 'st_1', visible: true }],
        expressionRefs: [{ id: 'exp_1', visible: false }],
      }),
      conflict: {
        fields: [
          { element: 'interval' },
          { element: 'strategy', id: 'st_1' },
          { element: 'expression', id: 'exp_1' },
        ],
      },
    });

    expect(
      conflictLinesOf(
        watchlist,
        'BTC',
        (id) => (id === 'st_1' ? 'Breakout' : undefined),
        (id) => (id === 'exp_1' ? 'EMA(9)' : undefined),
      ),
    ).toEqual([
      'Interval: 4H here, 1D on the account',
      'Strategy “Breakout”: hidden here, shown on the account',
      'Expression EMA(9): shown here, hidden on the account',
    ]);
    expect(conflictLinesOf(watchlist, 'ETH', none, none)).toEqual([]);
  });

  it('says nothing of a pair the watchlist does not hold', () => {
    expect(conflictLinesOf(joined(conflicted('BTC')), 'SOL', none, none)).toEqual([]);
  });
});
