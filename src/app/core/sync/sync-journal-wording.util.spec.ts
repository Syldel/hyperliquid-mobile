import { describeSyncEvent, formatSyncTime } from './sync-journal-wording.util';

const NOW = new Date(2026, 11, 1, 14, 30).getTime();
const EARLIER_TODAY = new Date(2026, 11, 1, 14, 3).getTime();

describe('formatSyncTime', () => {
  it('gives the time alone today, and the date with it otherwise', () => {
    expect(formatSyncTime(EARLIER_TODAY, NOW)).toBe('at 14:03');
    expect(formatSyncTime(new Date(2026, 10, 30, 9, 5).getTime(), NOW)).toBe('on 11-30 at 09:05');
  });
});

describe('describeSyncEvent', () => {
  it('tells each event in one sentence', () => {
    expect(describeSyncEvent({ at: 1, kind: 'deleted-on-account', name: 'HMA' }, 'library')).toBe(
      '“HMA” was deleted on another device, and removed here.',
    );
    expect(
      describeSyncEvent(
        {
          at: 1,
          kind: 'kept-as-copy',
          name: 'HMA',
          detail:
            "changed on another device (version 3): this device's version is kept as “HMA (conflict 12-01 14:03)”",
        },
        'library',
      ),
    ).toBe(
      "“HMA”: changed on another device (version 3): this device's version is kept as “HMA (conflict 12-01 14:03)”.",
    );
  });

  // Les événements des charts : le journal est commun, chacun doit pouvoir s'y lire.
  it('tells a merge, with what it kept, and a chart kept after a deletion elsewhere', () => {
    expect(
      describeSyncEvent(
        {
          at: 1,
          kind: 'merged',
          name: 'BTC',
          detail: 'EMA 21 removed on another device but changed here: kept',
        },
        'library',
      ),
    ).toBe(
      '“BTC” was changed here and on another device, and merged: EMA 21 removed on another device but changed here: kept.',
    );
    expect(describeSyncEvent({ at: 1, kind: 'merged', name: 'BTC' }, 'library')).toBe(
      '“BTC” was changed here and on another device, and merged.',
    );
    expect(describeSyncEvent({ at: 1, kind: 'kept-after-deletion', name: 'BTC' }, 'library')).toBe(
      '“BTC” was deleted on another device, but changed here: kept, and sent back.',
    );
  });

  it('tells a conflict waiting for a choice, and the choice made', () => {
    expect(
      describeSyncEvent(
        {
          at: 1,
          kind: 'conflict',
          name: 'BTC',
          detail: 'interval: 4H here, 1D on the account',
        },
        'library',
      ),
    ).toBe(
      '“BTC” was changed here and on another device: choose which to keep (interval: 4H here, 1D on the account).',
    );
    expect(
      describeSyncEvent(
        {
          at: 1,
          kind: 'conflict-resolved',
          name: 'BTC',
          detail: 'the account’s values kept',
        },
        'library',
      ),
    ).toBe('“BTC”: conflict settled, the account’s values kept.');
  });
});

describe('describeSyncEvent for each collection', () => {
  it('names the collection that has to join another account', () => {
    const event = {
      at: 1,
      kind: 'service-changed' as const,
      name: 'https://user.example',
      detail: 'was http://localhost:3010',
    };

    expect(describeSyncEvent(event, 'library')).toBe(
      'The user service changed to https://user.example (was http://localhost:3010): the library has to join that account.',
    );
    expect(describeSyncEvent(event, 'watchlist')).toBe(
      'The user service changed to https://user.example (was http://localhost:3010): the watchlist has to join that account.',
    );
  });
});
