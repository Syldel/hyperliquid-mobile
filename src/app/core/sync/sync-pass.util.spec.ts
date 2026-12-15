import { HttpErrorResponse } from '@angular/common/http';
import {
  applyConflict,
  applyDeleted,
  applyPull,
  applyWritten,
  resetForAnotherService,
  resolveMissing,
  syncFailureOf,
} from './sync-pass.util';
import {
  entry,
  note,
  NOTE_REFUSALS,
  NOTE_RULES,
  notes,
  record,
  type NoteRecord,
} from './testing/note-collection';

/**
 * Les règles d'un passage, éprouvées sur une collection d'essai qui n'est pas une stratégie : son
 * désaccord garde l'identité (une fusion, comme un chart) et ses entrées gardent le contenu de la
 * version sur laquelle elles reposent. Ce qui est propre aux stratégies — la copie, l'origine — est
 * éprouvé dans `library-sync.util.spec.ts`.
 */
describe('a sync pass', () => {
  const NOW = 1_000;

  describe('applyPull', () => {
    // Ceux-là sont jugés par le compte quand leur écriture part.
    it('leaves a document with a pending change for the account to judge when it is sent', () => {
      const pending = entry(note('a', 'here'), 1, 'write', note('a', 'v1'));
      const result = applyPull(notes([pending]), [record('a', 'there', 5)], NOTE_RULES, NOW);

      expect(result.collection.entries).toEqual([pending]);
      expect(result.collection.journal).toEqual([]);
    });

    // Un compte vide ou remplacé y ressemble trait pour trait : rien ne part sans confirmation.
    it('keeps a document the account no longer has without a trace, and reports it', () => {
      const synced = entry(note('a'), 2, 'none');
      const result = applyPull(notes([synced]), [], NOTE_RULES, NOW);

      expect(result.collection.entries).toEqual([synced]);
      expect(result.missing).toEqual([note('a')]);
    });

    it('removes a document deleted on the account, and says so', () => {
      const result = applyPull(
        notes([entry(note('a'), 2, 'none')]),
        [record('a', 'a', 3, '2026-12-15T00:00:00Z')],
        NOTE_RULES,
        NOW,
      );

      expect(result.collection.entries).toEqual([]);
      expect(result.collection.journal).toEqual([
        { at: NOW, kind: 'deleted-on-account', name: 'a' },
      ]);
    });

    it('rests a newer account version on its own content, and journals what changed', () => {
      const result = applyPull(
        notes([entry(note('a', 'v1'), 1, 'none'), entry(note('b', 'same'), 1, 'none')]),
        [record('a', 'v2', 2), record('b', 'same', 2)],
        NOTE_RULES,
        NOW,
      );

      expect(result.collection.entries).toEqual([
        entry(note('a', 'v2'), 2, 'none', note('a', 'v2')),
        entry(note('b', 'same'), 2, 'none', note('b', 'same')),
      ]);
      // Réécrit ailleurs au même contenu : rien à dire.
      expect(result.collection.journal).toEqual([
        { at: NOW, kind: 'updated-from-account', name: 'a' },
      ]);
    });

    it('hands a version older than the base to its collection rule, the account winning', () => {
      const result = applyPull(
        notes([entry(note('a', 'mine'), 4, 'none')]),
        [record('a', 'restored', 2)],
        NOTE_RULES,
        NOW,
      );

      expect(result.collection.entries).toEqual([
        {
          document: note('a', 'restored+mine'),
          base: 2,
          pending: 'write',
          baseContent: note('a', 'restored'),
        },
      ]);
    });

    it('keeps the very same entry at the version it rests on', () => {
      const synced = entry(note('a'), 3, 'none');
      const result = applyPull(notes([synced]), [record('a', 'a', 3)], NOTE_RULES, NOW);

      expect(result.collection.entries[0]).toBe(synced);
    });

    it('brings what only the account holds, not its traces', () => {
      const result = applyPull(
        notes([]),
        [record('a', 'v3', 3), record('gone', 'x', 2, '2026-12-15T00:00:00Z')],
        NOTE_RULES,
        NOW,
      );

      expect(result.collection.entries).toEqual([entry(note('a', 'v3'), 3, 'none')]);
      expect(result.collection.journal).toEqual([
        { at: NOW, kind: 'added-from-account', name: 'a' },
      ]);
    });
  });

  describe('applyWritten', () => {
    it('rests the document on the version the account stored, nothing pending', () => {
      const result = applyWritten(
        notes([entry(note('a', 'v2'), 1, 'write', note('a', 'v1'))]),
        note('a', 'v2'),
        record('a', 'v2', 2),
        NOTE_RULES,
      );

      expect(result.entries).toEqual([entry(note('a', 'v2'), 2, 'none', note('a', 'v2'))]);
    });

    // La fusion d'après partira de ce que le compte range, pas de ce qu'il rangeait avant.
    it('keeps an edit made during the send as a write on the new version', () => {
      const result = applyWritten(
        notes([entry(note('a', 'v3'), 1, 'write', note('a', 'v1'))]),
        note('a', 'v2'),
        record('a', 'v2', 2),
        NOTE_RULES,
      );

      expect(result.entries).toEqual([
        { document: note('a', 'v3'), base: 2, pending: 'write', baseContent: note('a', 'v2') },
      ]);
    });

    it('keeps a deletion made during the send, now on the new version', () => {
      const result = applyWritten(
        notes([entry(note('a', 'v2'), 1, 'delete', note('a', 'v1'))]),
        note('a', 'v2'),
        record('a', 'v2', 2),
        NOTE_RULES,
      );

      expect(result.entries[0]).toMatchObject({ base: 2, pending: 'delete' });
    });

    // Le compte le range maintenant : le retirer seulement d'ici le ferait revenir.
    it('brings back, as a pending deletion, a creation removed here during the send', () => {
      const result = applyWritten(notes([]), note('a'), record('a', 'a', 1), NOTE_RULES);

      expect(result.entries).toEqual([entry(note('a'), 1, 'delete', note('a'))]);
    });
  });

  describe('applyDeleted', () => {
    it('forgets a deletion the account took', () => {
      const result = applyDeleted(
        notes([entry(note('a'), 2, 'delete')]),
        'a',
        record('a', 'a', 3, '2026-12-15T00:00:00Z'),
        NOTE_RULES,
      );

      expect(result.entries).toEqual([]);
    });

    // Rajouté pendant l'envoi de sa suppression : l'écriture repose sur la trace, et la fera revivre
    // au lieu de prendre un `409` contre elle.
    it('keeps a document written again during the send, resting on the trace', () => {
      const trace = record('a', 'old', 3, '2026-12-15T00:00:00Z');
      const result = applyDeleted(
        notes([entry(note('a', 'fresh'), 2, 'write', note('a', 'old'))]),
        'a',
        trace,
        NOTE_RULES,
      );

      expect(result.entries).toEqual([
        { document: note('a', 'fresh'), base: 3, pending: 'write', baseContent: note('a', 'old') },
      ]);
    });

    it('changes nothing for a document no longer here', () => {
      const collection = notes([entry(note('b'), 1, 'none')]);

      expect(applyDeleted(collection, 'a', record('a', 'a', 2, 'x'), NOTE_RULES)).toBe(collection);
    });
  });

  describe('applyConflict', () => {
    it('settles the document as it is now, by its collection rule', () => {
      const result = applyConflict(
        notes([entry(note('a', 'here'), 1, 'write', note('a', 'v1'))]),
        'a',
        record('a', 'there', 2),
        NOTE_RULES,
        NOW,
      );

      expect(result.entries).toEqual([
        {
          document: note('a', 'there+here'),
          base: 2,
          pending: 'write',
          baseContent: note('a', 'there'),
        },
      ]);
    });

    // Un conflit répond à un envoi : sans rien en attente, rien n'a été envoyé.
    it('leaves a document with nothing pending as it is', () => {
      const collection = notes([entry(note('a'), 1, 'none')]);

      expect(applyConflict(collection, 'a', record('a', 'x', 2), NOTE_RULES, NOW)).toBe(collection);
    });
  });

  describe('resolveMissing', () => {
    const collection = notes([
      entry(note('a'), 2, 'none'),
      entry(note('b'), 3, 'write'),
      entry(note('c'), 1, 'none'),
    ]);

    it('removes the chosen documents here, and says so', () => {
      const result = resolveMissing(collection, ['a'], 'remove', NOTE_RULES, NOW);

      expect(result.entries.map((one) => one.document.key)).toEqual(['b', 'c']);
      expect(result.journal).toEqual([{ at: NOW, kind: 'removed-not-on-account', name: 'a' }]);
    });

    it('sends the chosen documents back as creations, as their collection makes them', () => {
      const result = resolveMissing(collection, ['a'], 'send-back', NOTE_RULES, NOW);

      expect(result.entries[0]).toEqual(entry(note('a'), 0, 'write'));
      expect(result.journal).toEqual([{ at: NOW, kind: 'sent-back', name: 'a', detail: 'as new' }]);
    });

    // Un document changé ici depuis n'est plus celui que l'utilisateur a vu manquer.
    it('leaves alone a chosen document that has a pending change', () => {
      const result = resolveMissing(collection, ['b'], 'remove', NOTE_RULES, NOW);

      expect(result.entries).toEqual(collection.entries);
      expect(result.journal).toEqual([]);
    });
  });

  it('makes everything a creation for another user service, and forgets pending deletions', () => {
    const result = resetForAnotherService(
      notes([entry(note('a', 'v2'), 4, 'none', note('a', 'v1')), entry(note('b'), 2, 'delete')], {
        account: { serviceUrl: 'http://old', joinedAt: 1, lastSyncedAt: 2 },
      }),
      'http://new',
      NOTE_RULES,
      NOW,
    );

    // Le contenu de référence se rapporte à l'ancien service : il part avec sa base.
    expect(result.entries).toEqual([entry(note('a', 'v2'), 0, 'write')]);
    expect(result.account).toBeNull();
    expect(result.journal).toEqual([
      { at: NOW, kind: 'service-changed', name: 'http://new', detail: 'was http://old' },
    ]);
  });

  describe('syncFailureOf', () => {
    const http = (status: number, error: unknown = null) =>
      new HttpErrorResponse({ status, error, url: 'fake' });

    it('reads a stale write with what the account holds', () => {
      const current = record('a', 'x', 3);

      expect(
        syncFailureOf<NoteRecord>(
          http(409, { code: 'STALE_VERSION', message: 'stale', current }),
          NOTE_REFUSALS,
        ),
      ).toEqual({ kind: 'conflict', current });
    });

    it("reads the collection's own refusals, with the account's message or its own", () => {
      expect(syncFailureOf(http(409, { code: 'NOTES_FULL' }), NOTE_REFUSALS)).toEqual({
        kind: 'full',
        message: 'The account holds too many notes.',
      });
      expect(
        syncFailureOf(
          http(400, { code: 'INVALID_NOTE', message: 'Text too long.' }),
          NOTE_REFUSALS,
        ),
      ).toEqual({ kind: 'rejected', message: 'Text too long.' });
    });

    // Le code d'une autre collection ne veut rien dire ici : le lire comme le sien tairait la cause.
    it("does not read another collection's refusal as its own", () => {
      expect(
        syncFailureOf(http(409, { code: 'STRATEGY_LIBRARY_FULL', message: 'full' }), NOTE_REFUSALS),
      ).toEqual({ kind: 'failed', message: 'The user service answered 409: full' });
    });

    it('reads an expired session, an unreachable service and a local error', () => {
      expect(syncFailureOf(http(401), NOTE_REFUSALS)).toEqual({ kind: 'unauthorized' });
      expect(syncFailureOf(http(0), NOTE_REFUSALS)).toEqual({
        kind: 'failed',
        message: 'The user service could not be reached.',
      });
      expect(syncFailureOf(new Error('storage full'), NOTE_REFUSALS)).toEqual({
        kind: 'failed',
        message: 'storage full',
      });
    });
  });
});
