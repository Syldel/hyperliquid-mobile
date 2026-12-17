import type { StrategyDocument } from '../models/strategy-document.model';
import { emptyWalletLibrary, type LibraryEntry, type WalletLibrary } from './library-state.util';
import {
  describeSyncEvent,
  formatSyncTime,
  syncStatusOf,
  type SyncStatusInput,
} from './library-sync-status.util';

const NOW = new Date(2026, 11, 1, 14, 30).getTime();
const EARLIER_TODAY = new Date(2026, 11, 1, 14, 3).getTime();

const doc = (id: string): StrategyDocument => ({
  id,
  name: id,
  block: { exitBehavior: 'STRATEGY_SIGNAL' },
  createdAt: 1,
  updatedAt: 1,
  schemaVersion: 2,
});

const joined = (
  entries: LibraryEntry[] = [],
  lastSyncedAt: number | null = EARLIER_TODAY,
): WalletLibrary => ({
  ...emptyWalletLibrary(),
  entries,
  account: { serviceUrl: 'u', joinedAt: 1, lastSyncedAt },
});

const input = (overrides: Partial<SyncStatusInput>): SyncStatusInput => ({
  loggedIn: true,
  library: joined(),
  phase: { kind: 'idle' },
  problems: 0,
  missing: 0,
  now: NOW,
  ...overrides,
});

describe('syncStatusOf', () => {
  describe('without a token', () => {
    // L'état courant, le jeton ne vivant qu'une heure : ni erreur ni alarme.
    it('says what waits here, and offers to sign in', () => {
      const library = joined([{ document: doc('st_a'), base: 0, pending: 'write' }]);

      expect(syncStatusOf(input({ loggedIn: false, library }))).toEqual({
        text: '1 change not on your account yet',
        tone: 'neutral',
        action: 'sign-in',
      });
    });

    it('says a library that never joined the account is on this device only', () => {
      const library: WalletLibrary = {
        ...emptyWalletLibrary(),
        entries: [{ document: doc('st_a'), base: 0, pending: 'write' }],
      };

      expect(syncStatusOf(input({ loggedIn: false, library })).text).toBe(
        'On this device only — not on your account yet',
      );
    });

    it('dates the last sync when nothing waits', () => {
      expect(syncStatusOf(input({ loggedIn: false })).text).toBe('Last synced at 14:03');
    });
  });

  it('shows a pass in progress without a button', () => {
    expect(syncStatusOf(input({ phase: { kind: 'syncing' } }))).toEqual({
      text: 'Syncing…',
      tone: 'neutral',
      action: null,
    });
  });

  it('counts what joining would send, and offers to review it', () => {
    const status = syncStatusOf(
      input({
        phase: {
          kind: 'join-needed',
          plan: {
            local: [
              { name: 'A', outcome: 'added' },
              { name: 'B', outcome: 'already-present' },
              { name: 'C', outcome: 'kept-as-copy' },
            ],
            fromAccount: [],
          },
        },
      }),
    );

    expect(status).toEqual({
      text: '2 strategies on this device are not on your account yet',
      tone: 'warning',
      action: 'review-join',
    });
  });

  it('names the reason a pass failed, and offers to retry', () => {
    expect(
      syncStatusOf(input({ phase: { kind: 'failed', message: 'The user service answered 500.' } })),
    ).toEqual({
      text: 'Sync failed: The user service answered 500.',
      tone: 'danger',
      action: 'retry',
    });
  });

  it('asks to sign in again when the account refused the session', () => {
    expect(syncStatusOf(input({ phase: { kind: 'signed-out' } })).action).toBe('sign-in');
  });

  // Une décision attend l'utilisateur : elle passe avant « Synced ».
  it('puts strategies the account no longer has before the time of the last pass', () => {
    expect(syncStatusOf(input({ phase: { kind: 'synced', at: NOW }, missing: 2 }))).toEqual({
      text: '2 strategies synced before are no longer on your account',
      tone: 'warning',
      action: 'review-missing',
    });
  });

  it('says how many documents could not be sent', () => {
    expect(syncStatusOf(input({ phase: { kind: 'synced', at: NOW }, problems: 1 })).text).toBe(
      '1 strategy could not be sent — see below',
    );
  });

  it('dates a complete pass', () => {
    expect(syncStatusOf(input({ phase: { kind: 'synced', at: EARLIER_TODAY } }))).toEqual({
      text: 'Synced at 14:03',
      tone: 'neutral',
      action: null,
    });
  });

  /**
   * Mesuré le 2026-12-01 dans le navigateur : un conflit réglé par une copie, puis le passage de
   * l'entrée sur la page, sans rien de neuf — le compte de ce que le premier avait fait disparaissait
   * de la ligne d'état. Ce qui est signalé, c'est ce que le journal contient de non lu.
   */
  it('points to the log until what it holds has been read, whatever the passes since', () => {
    const library: WalletLibrary = {
      ...joined(),
      journal: [
        { at: 1, kind: 'joined', name: 'u' },
        { at: 5, kind: 'kept-as-copy', name: 'HMA' },
        { at: 6, kind: 'added-from-account', name: 'RSI' },
      ],
      journalReadAt: 1,
    };

    expect(
      syncStatusOf(input({ library, phase: { kind: 'synced', at: EARLIER_TODAY } })).text,
    ).toBe('Synced at 14:03 · 2 new entries in the log');
  });

  it('offers to send what waits before any pass of this session', () => {
    const library = joined([{ document: doc('st_a'), base: 2, pending: 'delete' }]);

    expect(syncStatusOf(input({ library }))).toEqual({
      text: '1 change not sent yet',
      tone: 'neutral',
      action: 'sync',
    });
  });
});

describe('formatSyncTime', () => {
  it('gives the time alone today, and the date with it otherwise', () => {
    expect(formatSyncTime(EARLIER_TODAY, NOW)).toBe('at 14:03');
    expect(formatSyncTime(new Date(2026, 10, 30, 9, 5).getTime(), NOW)).toBe('on 11-30 at 09:05');
  });
});

describe('describeSyncEvent', () => {
  it('tells each event in one sentence', () => {
    expect(describeSyncEvent({ at: 1, kind: 'deleted-on-account', name: 'HMA' })).toBe(
      '“HMA” was deleted on another device, and removed here.',
    );
    expect(
      describeSyncEvent({
        at: 1,
        kind: 'kept-as-copy',
        name: 'HMA',
        detail:
          "changed on another device (version 3): this device's version is kept as “HMA (conflict 12-01 14:03)”",
      }),
    ).toBe(
      "“HMA”: changed on another device (version 3): this device's version is kept as “HMA (conflict 12-01 14:03)”.",
    );
  });

  // Les événements des charts : le journal est commun, chacun doit pouvoir s'y lire.
  it('tells a merge, with what it kept, and a chart kept after a deletion elsewhere', () => {
    expect(
      describeSyncEvent({
        at: 1,
        kind: 'merged',
        name: 'BTC',
        detail: 'EMA 21 removed on another device but changed here: kept',
      }),
    ).toBe(
      '“BTC” was changed here and on another device, and merged: EMA 21 removed on another device but changed here: kept.',
    );
    expect(describeSyncEvent({ at: 1, kind: 'merged', name: 'BTC' })).toBe(
      '“BTC” was changed here and on another device, and merged.',
    );
    expect(describeSyncEvent({ at: 1, kind: 'kept-after-deletion', name: 'BTC' })).toBe(
      '“BTC” was deleted on another device, but changed here: kept, and sent back.',
    );
  });

  it('tells a conflict waiting for a choice, and the choice made', () => {
    expect(
      describeSyncEvent({
        at: 1,
        kind: 'conflict',
        name: 'BTC',
        detail: 'interval: 4H here, 1D on the account',
      }),
    ).toBe(
      '“BTC” was changed here and on another device: choose which to keep (interval: 4H here, 1D on the account).',
    );
    expect(
      describeSyncEvent({
        at: 1,
        kind: 'conflict-resolved',
        name: 'BTC',
        detail: 'the account’s values kept',
      }),
    ).toBe('“BTC”: conflict settled, the account’s values kept.');
  });
});
