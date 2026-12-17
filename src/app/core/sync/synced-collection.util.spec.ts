import { entry, note, notes, NOTE_RULES, type NoteCollection } from './testing/note-collection';
import {
  liveEntries,
  pendingCount,
  readAccountState,
  readSyncState,
  SYNC_JOURNAL_LIMIT,
  unreadJournal,
  withJournal,
  withJournalRead,
  withListEtag,
  withLocalRemoval,
  withLocalWrite,
  withSyncedAt,
  type SyncEvent,
} from './synced-collection.util';

/**
 * Ce que l'appareil garde d'une collection synchronisée, éprouvé sur une collection d'essai qui
 * garde, comme un chart, le contenu de la version sur laquelle chaque document repose. Les
 * stratégies, qui n'en gardent rien, sont éprouvées par leurs propres specs.
 */
describe('synced collection', () => {
  const event = (at: number): SyncEvent => ({ at, kind: 'added-from-account', name: `n${at}` });

  describe('withLocalWrite', () => {
    it('adds a new document as a creation, built the way its collection builds entries', () => {
      const result = withLocalWrite(notes([]), note('a'), NOTE_RULES);

      expect(result.entries).toEqual([entry(note('a'), 0, 'write')]);
    });

    // Ce qu'une entrée garde d'autre — le contenu de référence d'un chart — est ce dont sa fusion
    // aura besoin : une écriture d'ici ne le touche pas.
    it('keeps the base and what the entry keeps besides, and makes it a pending write', () => {
      const stored = entry(note('a', 'v1'), 4, 'none');
      const result = withLocalWrite(notes([stored]), note('a', 'v2'), NOTE_RULES);

      expect(result.entries).toEqual([
        { document: note('a', 'v2'), base: 4, pending: 'write', baseContent: note('a', 'v1') },
      ]);
    });

    it('brings a pending deletion back to life', () => {
      const result = withLocalWrite(
        notes([entry(note('a'), 3, 'delete')]),
        note('a', 'again'),
        NOTE_RULES,
      );

      expect(result.entries[0]).toMatchObject({ base: 3, pending: 'write' });
    });
  });

  describe('withLocalRemoval', () => {
    it('forgets a document the account never had', () => {
      const result = withLocalRemoval(notes([entry(note('a'), 0, 'write')]), 'a', NOTE_RULES);

      expect(result.entries).toEqual([]);
    });

    it('keeps a document the account has as a pending deletion, hidden', () => {
      const collection = notes([entry(note('a'), 2, 'none'), entry(note('b'), 1, 'none')]);
      const result = withLocalRemoval(collection, 'a', NOTE_RULES);

      expect(result.entries[0]).toEqual(entry(note('a'), 2, 'delete', note('a')));
      expect(liveEntries(result).map((one) => one.document.key)).toEqual(['b']);
    });

    // Réécrire ferait partir un envoi de plus vers le compte, pour rien.
    it('changes nothing on a deletion already pending, or an unknown document', () => {
      const collection = notes([entry(note('a'), 2, 'delete')]);

      expect(withLocalRemoval(collection, 'a', NOTE_RULES)).toBe(collection);
      expect(withLocalRemoval(collection, 'z', NOTE_RULES)).toBe(collection);
    });
  });

  it('counts what the account has not taken yet', () => {
    const collection = notes([
      entry(note('a'), 1, 'none'),
      entry(note('b'), 0, 'write'),
      entry(note('c'), 2, 'delete'),
    ]);

    expect(pendingCount(collection)).toBe(2);
  });

  describe('the journal', () => {
    it(`keeps the last ${SYNC_JOURNAL_LIMIT} events, the newest last`, () => {
      const full = withJournal(
        notes([]),
        Array.from({ length: SYNC_JOURNAL_LIMIT }, (_, i) => event(i + 1)),
      );
      const result = withJournal(full, [event(1000)]);

      expect(result.journal).toHaveLength(SYNC_JOURNAL_LIMIT);
      expect(result.journal[0].at).toBe(2);
      expect(result.journal.at(-1)?.at).toBe(1000);
    });

    it('counts as unread only what came after it was read', () => {
      const collection = notes([], { journal: [event(10), event(20)], journalReadAt: 10 });

      expect(unreadJournal(collection)).toBe(1);
      expect(unreadJournal(withJournalRead(collection, 30))).toBe(0);
    });

    it('rewrites nothing when there is nothing unread, or nothing to add', () => {
      const collection = notes([], { journal: [event(10)], journalReadAt: 10 });

      expect(withJournalRead(collection, 30)).toBe(collection);
      expect(withJournal(collection, [])).toBe(collection);
    });
  });

  it('stamps a pass only on a collection that joined the account', () => {
    const alone = notes([]);
    const joined = notes([], {
      account: { serviceUrl: 'http://u', joinedAt: 1, lastSyncedAt: null },
    });

    expect(withSyncedAt(alone, 5)).toBe(alone);
    expect(withSyncedAt(joined, 5).account?.lastSyncedAt).toBe(5);
  });

  describe('the ETag of the list applied', () => {
    const link = { serviceUrl: 'http://u', joinedAt: 1, lastSyncedAt: 2 };

    it('is kept with the account link, and forgotten when there is none to keep', () => {
      const joined = notes([], { account: link });

      const tagged = withListEtag(joined, 'W/"2-a"');

      expect(tagged.account).toEqual({ ...link, listEtag: 'W/"2-a"' });
      expect(withListEtag(tagged, null).account).toStrictEqual(link);
    });

    it('rewrites nothing when it does not change, or before joining', () => {
      const tagged = notes([], { account: { ...link, listEtag: 'W/"2-a"' } });
      const alone = notes([]);

      expect(withListEtag(tagged, 'W/"2-a"')).toBe(tagged);
      expect(withListEtag(notes([], { account: link }), null).account).toStrictEqual(link);
      expect(withListEtag(alone, 'W/"2-a"')).toBe(alone);
    });

    // Le perdre ne coûte qu'une lecture complète : illisible, il est oublié, sans lever.
    it('is read back, or forgotten when it cannot be read', () => {
      const read = (listEtag: unknown) =>
        readAccountState({ account: { ...link, listEtag } }, () => new Error('unreadable link'))
          .account;

      expect(read('W/"2-a"')).toEqual({ ...link, listEtag: 'W/"2-a"' });
      expect(read(42)).toStrictEqual(link);
      expect(read('')).toStrictEqual(link);
      expect(read(undefined)).toStrictEqual(link);
    });
  });

  describe('reading what is stored', () => {
    it('reads a sync state, and refuses one that cannot be', () => {
      expect(readSyncState({ base: 3, pending: 'none' })).toEqual({ base: 3, pending: 'none' });
      // Jamais rangé sur le compte : il n'y a rien d'autre à faire que l'écrire.
      expect(readSyncState({ base: 0, pending: 'none' })).toBeNull();
      expect(readSyncState({ base: 0, pending: 'delete' })).toBeNull();
      expect(readSyncState({ base: -1, pending: 'write' })).toBeNull();
      expect(readSyncState({ base: 1.5, pending: 'write' })).toBeNull();
      expect(readSyncState({ base: 1, pending: 'later' })).toBeNull();
      expect(readSyncState({ pending: 'write' })).toBeNull();
    });

    it('reads the account link and the journal, absent ones included', () => {
      const unreadable = () => new Error('unreadable link');

      expect(readAccountState({}, unreadable)).toEqual({
        account: null,
        journal: [],
        journalReadAt: 0,
      });
      expect(
        readAccountState(
          {
            account: { serviceUrl: 'http://u', joinedAt: 1 },
            journal: [event(4)],
            journalReadAt: 4,
          },
          unreadable,
        ),
      ).toEqual({
        account: { serviceUrl: 'http://u', joinedAt: 1, lastSyncedAt: null },
        journal: [event(4)],
        journalReadAt: 4,
      });
    });

    // Le lire comme `null` ferait redemander la jonction sans dire pourquoi.
    it('throws the error its collection gives for an unreadable account link', () => {
      expect(() =>
        readAccountState({ account: { serviceUrl: 3 } }, () => new Error('unreadable link')),
      ).toThrow('unreadable link');
    });
  });

  // Le type `NoteCollection` sert ici d'exemple d'une collection qui ajoute son format.
  it('leaves what a collection adds to its envelope as it was', () => {
    const collection: NoteCollection = notes([entry(note('a'), 0, 'write')]);

    expect(withLocalWrite(collection, note('b'), NOTE_RULES).format).toBe(1);
  });
});
