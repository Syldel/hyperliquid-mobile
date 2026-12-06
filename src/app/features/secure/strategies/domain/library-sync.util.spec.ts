import { HttpErrorResponse } from '@angular/common/http';
import { MAX_STRATEGY_NAME_LENGTH, type StrategyLibraryRecord } from '@syldel/trading-shared-types';
import { withoutOrigin, type StrategyDocument } from '../models/strategy-document.model';
import { emptyWalletLibrary, type LibraryEntry, type WalletLibrary } from './library-state.util';
import {
  applyConflict,
  applyDeleted,
  applyJoin,
  applyPull,
  applyRemoval,
  applySave,
  applyWritten,
  conflictCopyName,
  documentOfRecord,
  joinSendsNothing,
  libraryFailureOf,
  ORIGIN_DROPPED,
  planJoin,
  resetForAnotherService,
  resolveMissing,
  sameContent,
  withSyncedAt,
} from './library-sync.util';

/**
 * Les règles de la synchronisation, document par document. La règle d'un désaccord est unique
 * (décidée le 2026-12-01, comme Joplin) : la version du compte garde l'`id`, celle d'ici est gardée
 * sous un nouvel `id` si elle diffère — jamais écrasée, jamais perdue.
 */

const NOW = Date.parse('2026-12-01T14:03:00.000Z');
const SERVICE = 'http://localhost:3010';

const doc = (id: string, name = id, extra: Partial<StrategyDocument> = {}): StrategyDocument => ({
  id,
  name,
  block: { exitBehavior: 'STRATEGY_SIGNAL' },
  createdAt: 1,
  updatedAt: 1,
  schemaVersion: 2,
  ...extra,
});

const record = (
  document: StrategyDocument,
  version: number,
  deletedAt: string | null = null,
): StrategyLibraryRecord => ({
  ...document,
  version,
  storedAt: '2026-12-01T10:00:00.000Z',
  deletedAt,
});

const TRACE_AT = '2026-12-01T11:00:00.000Z';

const entry = (
  document: StrategyDocument,
  base: number,
  pending: LibraryEntry['pending'] = 'none',
): LibraryEntry => ({ document, base, pending });

const joined = (...entries: LibraryEntry[]): WalletLibrary => ({
  ...emptyWalletLibrary(),
  entries,
  account: { serviceUrl: SERVICE, joinedAt: 1, lastSyncedAt: null },
});

const notJoined = (...documents: StrategyDocument[]): WalletLibrary => ({
  ...emptyWalletLibrary(),
  entries: documents.map((document) => entry(document, 0, 'write')),
});

let sequence = 0;
const newId = () => `st_new_${++sequence}`;

beforeEach(() => {
  sequence = 0;
});

const ids = (library: WalletLibrary) => library.entries.map((e) => e.document.id);
const kinds = (library: WalletLibrary) => library.journal.map((event) => event.kind);

describe('documentOfRecord', () => {
  it('leaves out what only the account writes', () => {
    expect(documentOfRecord(record(doc('st_a'), 3, TRACE_AT))).toEqual(doc('st_a'));
  });

  it('keeps a description only when the account holds one', () => {
    expect(documentOfRecord(record(doc('st_a'), 1))).not.toHaveProperty('description');
    expect(
      documentOfRecord(record(doc('st_a', 'A', { description: 'Trend' }), 1)).description,
    ).toBe('Trend');
  });
});

describe('sameContent', () => {
  // La même stratégie réécrite à une autre heure reste la même.
  it('ignores the dates', () => {
    expect(sameContent(doc('st_a'), doc('st_a', 'st_a', { updatedAt: 99 }))).toBe(true);
  });

  it('ignores the order of the keys of the block', () => {
    const a = doc('st_a', 'A', {
      block: { exitBehavior: 'NEVER', long: { signals: { enabled: true, entry: undefined! } } },
    });
    const b = doc('st_a', 'A', {
      block: { long: { signals: { entry: undefined!, enabled: true } }, exitBehavior: 'NEVER' },
    });
    expect(sameContent(a, b)).toBe(true);
  });

  it.each([
    ['the name', { name: 'Other' }],
    ['the description', { description: 'Now described' }],
    ['the block', { block: { exitBehavior: 'NEVER' as const } }],
  ])('tells apart a different %s', (_label, change) => {
    expect(sameContent(doc('st_a', 'A'), { ...doc('st_a', 'A'), ...change })).toBe(false);
  });
});

describe('libraryFailureOf', () => {
  const http = (status: number, error: unknown = null) =>
    new HttpErrorResponse({ status, error, url: 'u' });

  it('reads a stale write with what the account holds', () => {
    const current = record(doc('st_a'), 4);
    expect(libraryFailureOf(http(409, { code: 'STALE_VERSION', message: 'm', current }))).toEqual({
      kind: 'conflict',
      current,
    });
    expect(
      libraryFailureOf(http(409, { code: 'STALE_VERSION', message: 'm', current: null })),
    ).toEqual({ kind: 'conflict', current: null });
  });

  it('reads a full library, a refused document and an expired token', () => {
    expect(
      libraryFailureOf(http(409, { code: 'STRATEGY_LIBRARY_FULL', message: 'Full.' })),
    ).toEqual({ kind: 'full', message: 'Full.' });
    expect(
      libraryFailureOf(http(400, { code: 'INVALID_STRATEGY_DOCUMENT', message: 'Bad name.' })),
    ).toEqual({ kind: 'rejected', message: 'Bad name.' });
    expect(libraryFailureOf(http(401))).toEqual({ kind: 'unauthorized' });
  });

  it('names an unreachable service and any other answer', () => {
    expect(libraryFailureOf(http(0))).toEqual({
      kind: 'failed',
      message: 'The user service could not be reached.',
    });
    expect(libraryFailureOf(http(500, { message: 'Internal server error' }))).toEqual({
      kind: 'failed',
      message: 'The user service answered 500: Internal server error',
    });
    expect(libraryFailureOf(new Error('boom'))).toEqual({ kind: 'failed', message: 'boom' });
  });
});

describe('joining the account', () => {
  it('sends everything to an empty account', () => {
    const library = notJoined(doc('st_a'), doc('st_b'));

    expect(planJoin(library, [])).toEqual({
      local: [
        { name: 'st_a', outcome: 'added' },
        { name: 'st_b', outcome: 'added' },
      ],
      fromAccount: [],
    });

    const after = applyJoin(library, [], SERVICE, newId, NOW);
    expect(after.entries).toEqual(library.entries);
    expect(after.account).toEqual({ serviceUrl: SERVICE, joinedAt: NOW, lastSyncedAt: null });
    expect(after.journal).toEqual([
      { at: NOW, kind: 'joined', name: SERVICE, detail: '2 to send, 0 already there' },
    ]);
  });

  // Exporté du PC et collé sur le téléphone : la même stratégie, sous le même `id`.
  it('adopts the account version of the same strategy instead of sending it again', () => {
    const library = notJoined(doc('st_a', 'A', { updatedAt: 5 }));
    const records = [record(doc('st_a', 'A', { updatedAt: 9 }), 3)];

    expect(planJoin(library, records).local).toEqual([{ name: 'A', outcome: 'already-present' }]);

    const after = applyJoin(library, records, SERVICE, newId, NOW);
    expect(after.entries).toEqual([entry(doc('st_a', 'A', { updatedAt: 9 }), 3)]);
  });

  it('removes here a strategy deleted on the account with the same content', () => {
    const library = notJoined(doc('st_a', 'A'));
    const records = [record(doc('st_a', 'A'), 2, TRACE_AT)];

    expect(planJoin(library, records).local).toEqual([
      { name: 'A', outcome: 'deleted-on-account' },
    ]);

    const after = applyJoin(library, records, SERVICE, newId, NOW);
    expect(after.entries).toEqual([]);
    expect(kinds(after)).toEqual(['joined', 'deleted-on-account']);
  });

  it('keeps as a copy a strategy whose id holds something else on the account', () => {
    const library = notJoined(doc('st_a', 'Mine'));
    const records = [record(doc('st_a', 'Theirs'), 2)];

    expect(planJoin(library, records).local).toEqual([{ name: 'Mine', outcome: 'kept-as-copy' }]);

    const after = applyJoin(library, records, SERVICE, newId, NOW);
    expect(after.entries).toEqual([
      entry(doc('st_a', 'Theirs'), 2),
      entry(
        doc('st_new_1', conflictCopyName('Mine', NOW), { createdAt: NOW, updatedAt: NOW }),
        0,
        'write',
      ),
    ]);
    expect(after.journal.at(-1)).toMatchObject({ kind: 'kept-as-copy', name: 'Mine' });
  });

  it('brings here what the account holds and this device does not, but not its traces', () => {
    const records = [record(doc('st_x', 'From PC'), 1), record(doc('st_y', 'Gone'), 2, TRACE_AT)];

    expect(planJoin(notJoined(), records).fromAccount).toEqual(['From PC']);

    const after = applyJoin(notJoined(), records, SERVICE, newId, NOW);
    expect(after.entries).toEqual([entry(doc('st_x', 'From PC'), 1)]);
    expect(kinds(after)).toEqual(['joined', 'added-from-account']);
  });

  it('needs no confirmation when it would send nothing', () => {
    expect(joinSendsNothing({ local: [], fromAccount: ['From PC'] })).toBe(true);
    expect(
      joinSendsNothing({
        local: [
          { name: 'A', outcome: 'already-present' },
          { name: 'B', outcome: 'deleted-on-account' },
        ],
        fromAccount: [],
      }),
    ).toBe(true);
    expect(joinSendsNothing({ local: [{ name: 'A', outcome: 'added' }], fromAccount: [] })).toBe(
      false,
    );
    expect(
      joinSendsNothing({ local: [{ name: 'A', outcome: 'kept-as-copy' }], fromAccount: [] }),
    ).toBe(false);
  });
});

describe('applyPull', () => {
  it('takes a newer version from the account, and says so when the content changed', () => {
    const library = joined(entry(doc('st_a', 'Old name'), 2));

    const { library: after } = applyPull(library, [record(doc('st_a', 'New name'), 3)], newId, NOW);

    expect(after.entries).toEqual([entry(doc('st_a', 'New name'), 3)]);
    expect(after.journal).toEqual([
      { at: NOW, kind: 'updated-from-account', name: 'New name', detail: 'was “Old name”' },
    ]);
  });

  // Une version de plus au même contenu : une écriture identique ailleurs. Rien à raconter.
  it('moves to a newer version of the same content without a word', () => {
    const { library: after } = applyPull(
      joined(entry(doc('st_a'), 2)),
      [record(doc('st_a', 'st_a', { updatedAt: 7 }), 3)],
      newId,
      NOW,
    );

    expect(after.entries[0].base).toBe(3);
    expect(after.journal).toEqual([]);
  });

  it('changes nothing at the same version', () => {
    const library = joined(entry(doc('st_a'), 2));

    const { library: after, missing } = applyPull(library, [record(doc('st_a'), 2)], newId, NOW);

    expect(after.entries).toEqual(library.entries);
    expect(missing).toEqual([]);
  });

  it('removes here a strategy deleted on another device', () => {
    const { library: after } = applyPull(
      joined(entry(doc('st_a', 'A'), 2), entry(doc('st_b'), 1)),
      [record(doc('st_a', 'A'), 3, TRACE_AT), record(doc('st_b'), 1)],
      newId,
      NOW,
    );

    expect(ids(after)).toEqual(['st_b']);
    expect(after.journal).toEqual([{ at: NOW, kind: 'deleted-on-account', name: 'A' }]);
  });

  /**
   * Le contrat dit de retirer ici un document absent de la liste : sa trace a été purgée. Mais un
   * compte vide ou remplacé y ressemble trait pour trait — on demande, on n'efface pas.
   */
  it('reports a synced strategy the account no longer has, and leaves it untouched', () => {
    const library = joined(entry(doc('st_a', 'A'), 2));

    const { library: after, missing } = applyPull(library, [], newId, NOW);

    expect(missing).toEqual([doc('st_a', 'A')]);
    expect(after.entries).toEqual(library.entries);
  });

  // Celles-là, c'est le compte qui les juge, quand leur écriture part.
  it('leaves alone a document with a change waiting to be sent', () => {
    const library = joined(entry(doc('st_a', 'Mine'), 2, 'write'), entry(doc('st_b'), 3, 'delete'));

    const { library: after, missing } = applyPull(
      library,
      [record(doc('st_a', 'Theirs'), 5)],
      newId,
      NOW,
    );

    expect(after.entries).toEqual(library.entries);
    expect(missing).toEqual([]);
  });

  it('brings here a strategy created on another device, but not a trace', () => {
    const { library: after } = applyPull(
      joined(),
      [record(doc('st_x', 'From PC'), 1), record(doc('st_y'), 2, TRACE_AT)],
      newId,
      NOW,
    );

    expect(after.entries).toEqual([entry(doc('st_x', 'From PC'), 1)]);
    expect(kinds(after)).toEqual(['added-from-account']);
  });

  // Le compte restauré d'une sauvegarde : il fait autorité, et la version d'ici est gardée.
  it('yields to an account holding an older version, keeping this one as a copy', () => {
    const { library: after } = applyPull(
      joined(entry(doc('st_a', 'Newer here'), 5)),
      [record(doc('st_a', 'Older there'), 2)],
      newId,
      NOW,
    );

    expect(ids(after)).toEqual(['st_a', 'st_new_1']);
    expect(after.entries[0]).toEqual(entry(doc('st_a', 'Older there'), 2));
    expect(after.entries[1].pending).toBe('write');
  });
});

describe('applyWritten', () => {
  it('settles the document at the version the account gave it', () => {
    const sent = doc('st_a');

    const after = applyWritten(joined(entry(sent, 0, 'write')), sent, record(sent, 1));

    expect(after.entries).toEqual([entry(sent, 1)]);
  });

  // Ce qui a été envoyé n'est plus ce qui est rangé ici : l'édition repart, sur la nouvelle version.
  it('keeps a document edited during the send waiting, on the new version', () => {
    const sent = doc('st_a', 'Sent');
    const editedSince = doc('st_a', 'Edited since');

    const after = applyWritten(joined(entry(editedSince, 0, 'write')), sent, record(sent, 1));

    expect(after.entries).toEqual([entry(editedSince, 1, 'write')]);
  });

  /**
   * Une création supprimée ici pendant son envoi : le compte la range maintenant. L'oublier ici
   * la ferait revenir au passage suivant — la suppression part donc à son tour.
   */
  it('turns a creation deleted here during its send into a deletion to send', () => {
    const sent = doc('st_a');

    const after = applyWritten(joined(), sent, record(sent, 1));

    expect(after.entries).toEqual([entry(sent, 1, 'delete')]);
  });

  it('keeps a document deleted here during its send as a deletion, on the new version', () => {
    const sent = doc('st_a');

    const after = applyWritten(joined(entry(sent, 2, 'delete')), sent, record(sent, 3));

    expect(after.entries).toEqual([entry(sent, 3, 'delete')]);
  });
});

describe('applyDeleted', () => {
  it('forgets a deletion the account has taken', () => {
    const library = joined(entry(doc('st_a'), 2, 'delete'), entry(doc('st_b'), 1));

    const after = applyDeleted(library, 'st_a', record(doc('st_a'), 3, TRACE_AT));

    expect(ids(after)).toEqual(['st_b']);
  });

  it('changes nothing for an id it does not hold', () => {
    const library = joined(entry(doc('st_b'), 1));

    expect(applyDeleted(library, 'st_a', record(doc('st_a'), 3, TRACE_AT))).toBe(library);
  });
});

describe('applyConflict', () => {
  it('lets the account version take the id, and keeps the one written here as a copy', () => {
    const after = applyConflict(
      joined(entry(doc('st_a', 'Mine'), 2, 'write')),
      'st_a',
      record(doc('st_a', 'Theirs'), 3),
      newId,
      NOW,
    );

    expect(after.entries).toEqual([
      entry(doc('st_a', 'Theirs'), 3),
      entry(
        doc('st_new_1', conflictCopyName('Mine', NOW), { createdAt: NOW, updatedAt: NOW }),
        0,
        'write',
      ),
    ]);
    expect(after.journal).toEqual([
      {
        at: NOW,
        kind: 'kept-as-copy',
        name: 'Mine',
        detail: `changed on another device (version 3): this device's version is kept as “${conflictCopyName('Mine', NOW)}”`,
      },
    ]);
  });

  it('keeps as a copy a document edited here and deleted on another device', () => {
    const after = applyConflict(
      joined(entry(doc('st_a', 'Mine'), 2, 'write')),
      'st_a',
      record(doc('st_a', 'Before'), 3, TRACE_AT),
      newId,
      NOW,
    );

    expect(ids(after)).toEqual(['st_new_1']);
    expect(after.journal[0].detail).toMatch(/^deleted on another device: /);
  });

  // Une trace purgée : le compte n'a plus rien sous cet `id`. Rien ne revit en silence sous l'ancien.
  it('keeps as a copy a document the account no longer has at all', () => {
    const after = applyConflict(
      joined(entry(doc('st_a', 'Mine'), 2, 'write')),
      'st_a',
      null,
      newId,
      NOW,
    );

    expect(ids(after)).toEqual(['st_new_1']);
    expect(after.journal[0].detail).toMatch(/^no longer on the account: /);
  });

  // La réponse d'une écriture acceptée s'est perdue : la renvoyer rencontre sa propre version.
  it('adopts the account version without a copy when it holds the same content', () => {
    const after = applyConflict(
      joined(entry(doc('st_a', 'Mine'), 2, 'write')),
      'st_a',
      record(doc('st_a', 'Mine', { updatedAt: 3 }), 3),
      newId,
      NOW,
    );

    expect(after.entries).toEqual([entry(doc('st_a', 'Mine', { updatedAt: 3 }), 3)]);
    expect(after.journal).toEqual([]);
  });

  it('keeps the version as it is now, an edit made during the send included', () => {
    const library = joined(entry(doc('st_a', 'Edited during the send'), 2, 'write'));

    const after = applyConflict(library, 'st_a', record(doc('st_a', 'Theirs'), 3), newId, NOW);

    expect(after.entries[1].document.name).toBe(conflictCopyName('Edited during the send', NOW));
  });

  it('does not apply a deletion of a document changed elsewhere, and says so', () => {
    const after = applyConflict(
      joined(entry(doc('st_a', 'Mine'), 2, 'delete')),
      'st_a',
      record(doc('st_a', 'Theirs'), 3),
      newId,
      NOW,
    );

    expect(after.entries).toEqual([entry(doc('st_a', 'Theirs'), 3)]);
    expect(kinds(after)).toEqual(['deletion-not-applied']);
  });

  it('forgets a deletion the account already has, keeping no copy', () => {
    const library = joined(entry(doc('st_a'), 2, 'delete'));

    expect(
      applyConflict(library, 'st_a', record(doc('st_a'), 3, TRACE_AT), newId, NOW).entries,
    ).toEqual([]);
    expect(applyConflict(library, 'st_a', null, newId, NOW).entries).toEqual([]);
  });

  it('changes nothing for a document with nothing waiting', () => {
    const library = joined(entry(doc('st_a'), 2));

    expect(applyConflict(library, 'st_a', record(doc('st_a', 'X'), 3), newId, NOW)).toBe(library);
  });
});

/**
 * Enregistrer depuis l'éditeur. Un passage de synchronisation peut changer le document pendant
 * qu'on l'édite : on ne remplace que ce qu'on a lu, sinon la version de l'autre appareil
 * disparaîtrait sans conflit (éprouvé le 2026-12-06).
 */
describe('applySave', () => {
  const read = doc('st_a', 'Read');
  const mine = doc('st_a', 'Mine', { updatedAt: NOW });
  const save = (
    library: WalletLibrary,
    document: StrategyDocument,
    from: StrategyDocument | null,
  ) => applySave(library, document, from, newId, NOW);

  it('replaces the document it was edited from, on the version it already rests on', () => {
    const { library, outcome } = save(joined(entry(read, 3)), mine, read);

    expect(outcome).toEqual({ kind: 'written', document: mine });
    expect(library.entries).toEqual([entry(mine, 3, 'write')]);
    expect(library.journal).toEqual([]);
  });

  it('adds a new document as a creation to send', () => {
    const { library, outcome } = save(joined(), mine, null);

    expect(outcome).toEqual({ kind: 'written', document: mine });
    expect(library.entries).toEqual([entry(mine, 0, 'write')]);
  });

  it('never takes the id of a stored document for a new one', () => {
    const { library, outcome } = save(joined(entry(read, 3)), mine, null);

    expect(outcome.kind).toBe('kept-as-copy');
    expect(library.entries[0]).toEqual(entry(read, 3));
  });

  it('keeps the version that arrived while editing, and the edit as a copy to send', () => {
    const arrived = doc('st_a', 'From the PC');

    const { library, outcome } = save(joined(entry(arrived, 4)), mine, read);

    const copy = {
      ...mine,
      id: 'st_new_1',
      name: conflictCopyName('Mine', NOW),
      createdAt: NOW,
      updatedAt: NOW,
    };
    expect(outcome).toEqual({ kind: 'kept-as-copy', document: copy, since: 'changed' });
    expect(library.entries).toEqual([entry(arrived, 4), entry(copy, 0, 'write')]);
    expect(library.journal).toEqual([
      {
        at: NOW,
        kind: 'kept-as-copy',
        name: 'Mine',
        detail: `changed on another device while it was being edited: this device's version is kept as “${copy.name}”`,
      },
    ]);
  });

  // Réécrire sous le même `id` ressusciterait une stratégie que l'utilisateur a supprimée.
  it.each([
    ['is gone', joined()],
    ['is waiting to be deleted', joined(entry(read, 3, 'delete'))],
  ])('keeps the edit as a copy when the document %s', (_, before) => {
    const { library, outcome } = save(before, mine, read);

    expect(outcome).toMatchObject({ kind: 'kept-as-copy', since: 'deleted' });
    expect(library.entries).toEqual([...before.entries, entry(outcome.document, 0, 'write')]);
    expect(outcome.document.id).toBe('st_new_1');
    expect(library.journal[0].detail).toMatch(/^deleted on another device/);
  });

  it.each([
    ['newer-kept', 'nothing was edited', read],
    [
      'written',
      'the edit is the same as what arrived',
      doc('st_a', 'From the PC', { updatedAt: NOW }),
    ],
  ])('answers %s and makes no copy when %s', (kind, _, document) => {
    const arrived = doc('st_a', 'From the PC');
    const before = joined(entry(arrived, 4));

    const { library, outcome } = save(before, document, read);

    expect(outcome).toEqual({ kind, document: arrived });
    expect(library).toBe(before);
  });

  // L'accusé du compte fait avancer la base, et l'origine peut arriver après coup : rien de ce
  // que l'utilisateur voit n'a changé sous l'éditeur.
  it('sees no change in a new date, a new version or an origin added by the account', () => {
    const origin = { publishedId: 'pub_1', version: 1, name: 'Read', author: 'rabby_01' };
    const stored = { ...read, updatedAt: 50, forkedFrom: origin };

    const { library, outcome } = save(joined(entry(stored, 9)), mine, read);

    expect(outcome).toEqual({ kind: 'written', document: { ...mine, forkedFrom: origin } });
    expect(library.entries).toEqual([
      entry({ ...mine, forkedFrom: origin } as StrategyDocument, 9, 'write'),
    ]);
  });

  it('leaves the origin with the stored version, not with the copy', () => {
    const origin = { publishedId: 'pub_1', version: 1, name: 'Read', author: 'rabby_01' };
    const arrived = doc('st_a', 'From the PC', { forkedFrom: origin });

    const { library, outcome } = save(
      joined(entry(arrived, 4)),
      { ...mine, forkedFrom: origin },
      { ...read, forkedFrom: origin },
    );

    expect(outcome.document).not.toHaveProperty('forkedFrom');
    expect(library.entries[0].document.forkedFrom).toEqual(origin);
    expect(library.journal[0].detail).toContain(ORIGIN_DROPPED);
  });
});

describe('applyRemoval', () => {
  it('turns the document that was read into a deletion to send', () => {
    const before = joined(entry(doc('st_a'), 3));

    expect(applyRemoval(before, doc('st_a', 'st_a', { updatedAt: 99 }))).toEqual({
      library: joined(entry(doc('st_a'), 3, 'delete')),
      removed: true,
    });
  });

  // Arrivée pendant que la confirmation était ouverte : personne n'a décidé de la supprimer.
  it('leaves alone a version that was never seen', () => {
    const before = joined(entry(doc('st_a', 'From the PC'), 4));

    const { library, removed } = applyRemoval(before, doc('st_a', 'Read'));

    expect(removed).toBe(false);
    expect(library).toBe(before);
  });

  it('has nothing left to do for a document already gone', () => {
    expect(applyRemoval(joined(), doc('st_a'))).toEqual({ library: joined(), removed: true });
  });
});

describe('resolveMissing', () => {
  const library = joined(entry(doc('st_a', 'A'), 2), entry(doc('st_b', 'B'), 1));

  it('removes here what the user chose to remove, and records it', () => {
    const after = resolveMissing(library, ['st_a'], 'remove', NOW);

    expect(ids(after)).toEqual(['st_b']);
    expect(after.journal).toEqual([{ at: NOW, kind: 'removed-not-on-account', name: 'A' }]);
  });

  it('sends back as a creation what the user chose to keep', () => {
    const after = resolveMissing(library, ['st_a'], 'send-back', NOW);

    expect(after.entries[0]).toEqual(entry(doc('st_a', 'A'), 0, 'write'));
    expect(kinds(after)).toEqual(['sent-back']);
  });
});

describe('resetForAnotherService', () => {
  /**
   * Passer l'app du service de développement à celui de production : sans cela, le compte vide de
   * production aurait fait retirer ici tout ce qui avait été synchronisé avec le développement.
   */
  it('makes everything a write again, to join the new account explicitly', () => {
    const library = joined(
      entry(doc('st_a'), 4),
      entry(doc('st_b'), 2, 'write'),
      entry(doc('st_c'), 3, 'delete'),
    );

    const after = resetForAnotherService(library, 'https://prod.example', NOW);

    expect(after.account).toBeNull();
    expect(after.entries).toEqual([entry(doc('st_a'), 0, 'write'), entry(doc('st_b'), 0, 'write')]);
    expect(after.journal).toEqual([
      { at: NOW, kind: 'service-changed', name: 'https://prod.example', detail: `was ${SERVICE}` },
    ]);
  });
});

describe('withSyncedAt', () => {
  it('dates the last complete pass of a joined library', () => {
    expect(withSyncedAt(joined(), NOW).account!.lastSyncedAt).toBe(NOW);
    expect(withSyncedAt(emptyWalletLibrary(), NOW).account).toBeNull();
  });
});

describe('conflictCopyName', () => {
  it('dates the copy to the minute of the device', () => {
    expect(conflictCopyName('HMA 9X21', NOW)).toMatch(
      /^HMA 9X21 \(conflict \d{2}-\d{2} \d{2}:\d{2}\)$/,
    );
  });

  // Un nom refusé par le compte laisserait la copie bloquée ici, en attente.
  it('stays within the length the account accepts', () => {
    const name = conflictCopyName('x'.repeat(MAX_STRATEGY_NAME_LENGTH), NOW);

    expect(name).toHaveLength(MAX_STRATEGY_NAME_LENGTH);
    expect(name).toMatch(/\(conflict .+\)$/);
  });
});

/**
 * L'origine d'une copie de la marketplace (`forkedFrom`) : le compte seul l'écrit, à l'import
 * (trading-shared-types 0.47.0), et refuse toute création qui la porte. L'app la **porte** — relue,
 * renvoyée égale — et la retire de toute copie dérivée, en le disant (5e2a, 2026-12-05).
 */
describe('the origin of a marketplace copy', () => {
  const origin = {
    publishedId: 'pub_5b0e7c1a-2f3d-4e8b-9a6c-1d2e3f4a5b6c',
    version: 2,
    name: 'Basic HMA 9X21',
    author: 'rabby_01',
  };
  const copy = (name = 'Basic HMA 9X21', extra: Partial<StrategyDocument> = {}) =>
    doc('st_copy', name, { forkedFrom: origin, ...extra });

  it('is carried from the account, as the account set it', () => {
    expect(documentOfRecord(record(copy(), 1)).forkedFrom).toEqual(origin);
  });

  it('is not invented for a document stored without one', () => {
    expect(documentOfRecord(record(doc('st_a'), 1))).not.toHaveProperty('forkedFrom');
  });

  // Une copie rangée sur l'appareil avant 5e2a a été lue sans son origine : à la même version, le
  // compte, seul à l'écrire, fait foi — sans rien envoyer ni rien inscrire au journal.
  it('is taken from the account by a copy read before the app carried it', () => {
    const readBefore = withoutOrigin(copy());

    const after = applyPull(joined(entry(readBefore, 2)), [record(copy(), 2)], newId, NOW);

    expect(after.library.entries).toEqual([entry(copy(), 2)]);
    expect(after.library.journal).toEqual([]);
  });

  it('leaves untouched a copy that already carries the origin of the account', () => {
    const settled = entry(copy(), 2);

    const after = applyPull(joined(settled), [record(copy(), 2)], newId, NOW);

    expect(after.library.entries[0]).toBe(settled);
  });

  // Un remplacement qui omet l'origine la laisse au compte, qui la rend : rien ne repart.
  it('is taken back from the answer to a replace that omitted it', () => {
    const sent = withoutOrigin(copy('Renamed'));

    const after = applyWritten(joined(entry(sent, 1, 'write')), sent, record(copy('Renamed'), 2));

    expect(after.entries).toEqual([entry(copy('Renamed'), 2)]);
  });

  it('stays with the account version on a conflict, and leaves the copy of this device without it', () => {
    const after = applyConflict(
      joined(entry(copy('Mine'), 2, 'write')),
      'st_copy',
      record(copy('Theirs'), 3),
      newId,
      NOW,
    );

    expect(after.entries).toEqual([
      entry(copy('Theirs'), 3),
      entry(
        doc('st_new_1', conflictCopyName('Mine', NOW), { createdAt: NOW, updatedAt: NOW }),
        0,
        'write',
      ),
    ]);
    expect(after.journal.at(-1)?.detail).toBe(
      `changed on another device (version 3): this device's version is kept as “${conflictCopyName('Mine', NOW)}”, ${ORIGIN_DROPPED}`,
    );
  });

  // Le compte n'a plus rien sous cet `id`, pas même une trace : la seule version qui reste est
  // celle d'ici, et elle repart en création — sans origine, que le compte refuserait.
  it('is dropped from a copy sent back to the account, and the journal says so', () => {
    const after = resolveMissing(joined(entry(copy(), 2)), ['st_copy'], 'send-back', NOW);

    expect(after.entries).toEqual([entry(withoutOrigin(copy()), 0, 'write')]);
    expect(after.journal).toEqual([
      { at: NOW, kind: 'sent-back', name: 'Basic HMA 9X21', detail: ORIGIN_DROPPED },
    ]);
  });

  it('says nothing more of a document sent back that had no origin', () => {
    const after = resolveMissing(joined(entry(doc('st_a', 'A'), 2)), ['st_a'], 'send-back', NOW);

    expect(after.journal).toEqual([{ at: NOW, kind: 'sent-back', name: 'A' }]);
  });

  // Une copie importée ne peut arriver à une jonction que depuis un autre service de comptes, dont
  // la fiche ne veut rien dire pour celui-ci.
  it('is dropped from a copy the joined account does not hold, and the join says so', () => {
    const library = notJoined(copy(), doc('st_b', 'B'));

    const after = applyJoin(library, [], SERVICE, newId, NOW);

    expect(after.entries).toEqual([
      entry(withoutOrigin(copy()), 0, 'write'),
      entry(doc('st_b', 'B'), 0, 'write'),
    ]);
    expect(after.journal[0]?.detail).toBe(
      '2 to send, 1 of them without their marketplace origin, 0 already there',
    );
  });

  it('is taken from the joined account when it already holds the same copy', () => {
    const library = notJoined(withoutOrigin(copy()));

    const after = applyJoin(library, [record(copy(), 3)], SERVICE, newId, NOW);

    expect(after.entries).toEqual([entry(copy(), 3)]);
  });
});
