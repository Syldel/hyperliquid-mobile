import type { StrategyDocument } from '../models/strategy-document.model';
import {
  emptyWalletLibrary,
  liveDocuments,
  pendingCount,
  readWalletLibrary,
  SYNC_JOURNAL_LIMIT,
  unreadJournal,
  withJournal,
  withJournalRead,
  withLocalRemoval,
  withLocalWrite,
  type WalletLibrary,
} from './library-state.util';

const doc = (id: string, name = id): StrategyDocument => ({
  id,
  name,
  block: { exitBehavior: 'STRATEGY_SIGNAL' },
  createdAt: 1,
  updatedAt: 1,
  schemaVersion: 2,
});

const synced = (document: StrategyDocument, base: number) =>
  ({ document, base, pending: 'none' }) as const;

describe('readWalletLibrary', () => {
  it('reads nothing stored as an empty library that has not joined an account', () => {
    expect(readWalletLibrary(undefined)).toEqual(emptyWalletLibrary());
    expect(readWalletLibrary(null)).toEqual(emptyWalletLibrary());
  });

  // Le format 1, avant 5c : la liste nue. Rien de ce qu'elle porte n'est sur le compte.
  it('reads the bare list of format 1 as writes waiting for an account not joined yet', () => {
    const library = readWalletLibrary([doc('st_a'), doc('st_b')]);

    expect(library.account).toBeNull();
    expect(library.entries).toEqual([
      { document: doc('st_a'), base: 0, pending: 'write' },
      { document: doc('st_b'), base: 0, pending: 'write' },
    ]);
  });

  it('migrates a version 1 document of a format 1 list to its block', () => {
    const library = readWalletLibrary([
      { id: 'st_v1', name: 'Old', rules: {}, createdAt: 1, updatedAt: 1, schemaVersion: 1 },
    ]);

    expect(library.entries[0].document.schemaVersion).toBe(2);
    expect(library.entries[0].document.block).toEqual({ exitBehavior: 'STRATEGY_SIGNAL' });
  });

  it('reads format 2 as stored', () => {
    const stored: WalletLibrary = {
      format: 2,
      entries: [synced(doc('st_a'), 3), { document: doc('st_b'), base: 2, pending: 'delete' }],
      account: { serviceUrl: 'http://localhost:3010', joinedAt: 5, lastSyncedAt: 6 },
      journal: [{ at: 6, kind: 'joined', name: 'http://localhost:3010' }],
      journalReadAt: 6,
    };

    expect(readWalletLibrary(structuredClone(stored))).toEqual(stored);
  });

  // Écarter une entrée, c'était l'effacer à la prochaine écriture, sans que personne l'ait vue.
  it('refuses loudly an entry whose document it cannot read', () => {
    expect(() =>
      readWalletLibrary({
        format: 2,
        entries: [{ document: { id: 'st_x', name: 'Mangled' }, base: 1, pending: 'none' }],
        account: null,
        journal: [],
      }),
    ).toThrow('Strategy library entry 1 ("Mangled") has neither a block nor rules');
  });

  it.each([
    ['a negative base', { base: -1, pending: 'none' }],
    ['an unknown pending change', { base: 1, pending: 'later' }],
    // `base` 0 : jamais rangé. Il n'y a rien d'autre à en faire que l'écrire.
    ['a base of 0 not waiting to be written', { base: 0, pending: 'none' }],
  ])('refuses loudly an entry with %s', (_label, state) => {
    expect(() =>
      readWalletLibrary({
        format: 2,
        entries: [{ document: doc('st_a', 'Breakout'), ...state }],
        account: null,
        journal: [],
      }),
    ).toThrow('Strategy library entry 1 ("Breakout") carries an unreadable sync state');
  });

  // La lire comme `null` ferait redemander la jonction sans dire pourquoi.
  it('refuses loudly an account link it cannot read', () => {
    expect(() =>
      readWalletLibrary({ format: 2, entries: [], account: { serviceUrl: 3 }, journal: [] }),
    ).toThrow('names its account in a form this build cannot read');
  });

  it('refuses loudly a format it does not know', () => {
    expect(() => readWalletLibrary({ format: 3, entries: [] })).toThrow(
      'stored in a format this build cannot read',
    );
  });
});

describe('local gestures', () => {
  const joined = (...entries: WalletLibrary['entries']): WalletLibrary => ({
    ...emptyWalletLibrary(),
    entries,
    account: { serviceUrl: 'u', joinedAt: 1, lastSyncedAt: null },
  });

  it('adds a new document as a creation to send', () => {
    const library = withLocalWrite(emptyWalletLibrary(), doc('st_a'));

    expect(library.entries).toEqual([{ document: doc('st_a'), base: 0, pending: 'write' }]);
  });

  // L'écriture repose sur la version que l'appareil a lue : c'est elle que le compte vérifiera.
  it('keeps the base of an edited document and marks it to write', () => {
    const edited = { ...doc('st_a'), name: 'Renamed' };

    const library = withLocalWrite(joined(synced(doc('st_a'), 4)), edited);

    expect(library.entries).toEqual([{ document: edited, base: 4, pending: 'write' }]);
  });

  it('forgets a document the account never stored', () => {
    const library = withLocalRemoval(withLocalWrite(emptyWalletLibrary(), doc('st_a')), 'st_a');

    expect(library.entries).toEqual([]);
  });

  // L'effacer tout de suite le ferait revenir au passage suivant : le compte le range toujours.
  it('keeps a stored document as a deletion to send, hidden from the screens', () => {
    const library = withLocalRemoval(
      joined(synced(doc('st_a'), 4), synced(doc('st_b'), 1)),
      'st_a',
    );

    expect(library.entries[0]).toEqual({ document: doc('st_a'), base: 4, pending: 'delete' });
    expect(liveDocuments(library)).toEqual([doc('st_b')]);
    expect(pendingCount(library)).toBe(1);
  });

  it('leaves the library as it is when removing an unknown id', () => {
    const library = joined(synced(doc('st_a'), 4));

    expect(withLocalRemoval(library, 'st_unknown')).toBe(library);
  });
});

describe('withJournal', () => {
  it('keeps only the latest events', () => {
    let library = emptyWalletLibrary();
    for (let at = 1; at <= SYNC_JOURNAL_LIMIT + 5; at++) {
      library = withJournal(library, [{ at, kind: 'added-from-account', name: `n${at}` }]);
    }

    expect(library.journal).toHaveLength(SYNC_JOURNAL_LIMIT);
    expect(library.journal[0].at).toBe(6);
    expect(library.journal.at(-1)!.at).toBe(SYNC_JOURNAL_LIMIT + 5);
  });

  it('leaves the library as it is when there is nothing to record', () => {
    const library = emptyWalletLibrary();

    expect(withJournal(library, [])).toBe(library);
  });
});

describe('reading the journal', () => {
  const library = withJournal(emptyWalletLibrary(), [
    { at: 10, kind: 'joined', name: 'u' },
    { at: 20, kind: 'kept-as-copy', name: 'HMA' },
  ]);

  // Un conflit réglé par une copie reste signalé tant que le journal n'a pas été ouvert.
  it('counts what came after the last reading, whatever the passes since', () => {
    expect(unreadJournal(library)).toBe(2);
    expect(unreadJournal({ ...library, journalReadAt: 10 })).toBe(1);
  });

  it('counts nothing once the journal was opened', () => {
    expect(unreadJournal(withJournalRead(library, 30))).toBe(0);
  });

  it('writes nothing when there was nothing new to read', () => {
    const read = withJournalRead(library, 30);

    expect(withJournalRead(read, 40)).toBe(read);
  });
});
