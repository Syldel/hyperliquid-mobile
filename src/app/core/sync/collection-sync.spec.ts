import { HttpErrorResponse } from '@angular/common/http';
import { signal } from '@angular/core';
import { CollectionSync, type CollectionJoin } from './collection-sync';
import { applyPull, syncFailureOf } from './sync-pass.util';
import {
  entry,
  FakeNoteAccount,
  note,
  NOTE_REFUSALS,
  NOTE_RULES,
  notes,
  NoteStore,
  record,
  type Note,
  type NoteCollection,
  type NoteEntry,
  type NoteRecord,
} from './testing/note-collection';

/**
 * Le passage commun, de bout en bout, sur une collection d'essai contre un compte aux règles de
 * `nest-mongo-user`. Les stratégies l'éprouvent par `strategy-library-sync.service.spec.ts` ; ici,
 * ce qu'elles ne peuvent pas exercer — un désaccord réglé sous la même identité, comme le fera la
 * fusion d'un chart — et les refus que leur spec ne couvrait pas (mesuré par mutation le
 * 2026-12-15).
 */
describe('CollectionSync', () => {
  const WALLET = '0xaaa';
  const SERVICE = 'http://localhost:3010';
  const JOINED = { serviceUrl: SERVICE, joinedAt: 1, lastSyncedAt: null };

  let store: NoteStore;
  let account: FakeNoteAccount;
  let loggedIn: ReturnType<typeof signal<boolean>>;
  let check: (document: Note) => string[];
  /** Le service de comptes configuré : l'utilisateur peut en changer. */
  let service: string;
  let sync: CollectionSync<Note, NoteRecord, NoteEntry, NoteCollection, string[]>;

  /** La jonction d'essai : le plan nomme ce qu'elle demande ; l'appliquer rejoint le compte. */
  const join = {
    plan: (collection: NoteCollection) => collection.entries.map((one) => one.document.key),
    asksNothing: (plan: string[]) => plan.length === 0,
    apply: (
      collection: NoteCollection,
      records: readonly NoteRecord[],
      serviceUrl: string,
      now: number,
    ) => ({
      ...applyPull(collection, records, NOTE_RULES, now).collection,
      account: { serviceUrl, joinedAt: now, lastSyncedAt: null },
    }),
  };

  /** Le même moteur, avec une autre jonction : celle qui reçoit des choix, ou ne demande rien. */
  const engineWith = (custom: CollectionJoin<NoteCollection, NoteRecord, string[], string[]>) =>
    new CollectionSync({
      logPrefix: '[NoteSync]',
      store,
      api: account,
      rules: NOTE_RULES,
      join: custom,
      check: () => [],
      failureOf: (error) => syncFailureOf(error, NOTE_REFUSALS),
      currentAddress: () => WALLET,
      isLoggedIn: () => loggedIn(),
      serviceUrl: () => service,
    });

  const stored = () => store.byWallet.get(WALLET)!;
  const seed = (collection: NoteCollection) => store.byWallet.set(WALLET, collection);

  beforeEach(() => {
    store = new NoteStore();
    account = new FakeNoteAccount();
    loggedIn = signal(true);
    check = () => [];
    service = SERVICE;
    sync = new CollectionSync({
      logPrefix: '[NoteSync]',
      store,
      api: account,
      rules: NOTE_RULES,
      join,
      check: (document) => check(document),
      failureOf: (error) => syncFailureOf(error, NOTE_REFUSALS),
      currentAddress: () => WALLET,
      isLoggedIn: () => loggedIn(),
      serviceUrl: () => service,
    });
  });

  describe('a disagreement settled under the same identity', () => {
    beforeEach(() => {
      // Modifiée ici sur la version 1 ; le compte est passé à 2 sur un autre appareil.
      account.seed(record('a', 'there', 2));
      seed(notes([entry(note('a', 'here'), 1, 'write', note('a', 'v1'))], { account: JOINED }));
    });

    it('sends the settled document again in the same pass, on the account version', async () => {
      await sync.sync();

      expect(account.writes).toEqual([
        { key: 'a', expectedVersion: 1 },
        { key: 'a', expectedVersion: 2 },
      ]);
      expect(account.records.get('a')).toMatchObject({ text: 'there+here', version: 3 });
      expect(stored().entries).toEqual([
        entry(note('a', 'there+here'), 3, 'none', note('a', 'there+here')),
      ]);
      expect(sync.phase()).toMatchObject({ kind: 'synced' });
    });

    // Un troisième appareil qui écrit à chaque fois : le passage s'arrête là, et le suivant reprend.
    it('leaves it pending after a second conflict in the same pass, never looping', async () => {
      account.beforeWrite = (key) => {
        const current = account.records.get(key)!;
        account.records.set(key, { ...current, version: current.version + 1 });
      };

      await sync.sync();

      // Réglé sur ce que le compte a rendu au second refus, mais pas renvoyé dans ce passage.
      expect(account.writes).toHaveLength(2);
      expect(stored().entries[0]).toMatchObject({ pending: 'write', base: 4 });

      account.beforeWrite = null;
      await sync.sync();

      expect(stored().entries[0]).toMatchObject({ pending: 'none', base: 5 });
    });
  });

  // Le conflit d'un chart attend le choix de l'utilisateur : rien ne doit partir avant.
  describe('a change the user must settle first', () => {
    const held = (one: NoteEntry) => one.document.text.startsWith('?');

    beforeEach(() => {
      sync = new CollectionSync({
        logPrefix: '[NoteSync]',
        store,
        api: account,
        rules: { ...NOTE_RULES, held },
        join,
        check: () => [],
        failureOf: (error) => syncFailureOf(error, NOTE_REFUSALS),
        currentAddress: () => WALLET,
        isLoggedIn: () => loggedIn(),
        serviceUrl: () => service,
      });
      seed(
        notes([entry(note('a', '?'), 0, 'write'), entry(note('b'), 0, 'write')], {
          account: JOINED,
        }),
      );
    });

    it('is not sent, and the others are', async () => {
      await sync.sync();

      expect(account.writes.map((one) => one.key)).toEqual(['b']);
      expect(stored().entries[0]).toMatchObject({ pending: 'write', base: 0 });
      expect(sync.phase()).toMatchObject({ kind: 'synced' });
    });

    // « Synchronisé à 14:03 » ne doit pas couvrir un changement resté ici.
    it('keeps the collection from being stamped synced while it waits', async () => {
      await sync.sync();

      expect(stored().account?.lastSyncedAt).toBeNull();
    });

    // Un envoi qui n'aurait rien à faire partir n'affiche même pas « Syncing… ».
    it('is not sent by a send either, which calls nothing when only it waits', async () => {
      seed(notes([entry(note('a', '?'), 0, 'write')], { account: JOINED }));

      await sync.send();

      expect(account.writes).toEqual([]);
      expect(sync.phase()).toEqual({ kind: 'idle' });
    });

    it('is sent at the next pass once settled', async () => {
      await sync.sync();
      seed({
        ...stored(),
        entries: stored().entries.map((one) =>
          one.document.key === 'a' ? { ...one, document: note('a', 'settled') } : one,
        ),
      });

      await sync.sync();

      expect(account.records.get('a')).toMatchObject({ text: 'settled' });
      expect(stored().account?.lastSyncedAt).not.toBeNull();
    });
  });

  describe('what the account refuses', () => {
    beforeEach(() => {
      seed(
        notes([entry(note('a', 'too long'), 0, 'write'), entry(note('b'), 0, 'write')], {
          account: JOINED,
        }),
      );
    });

    it('reports a document the account refuses, keeps it pending, and sends the others', async () => {
      account.failNext = new HttpErrorResponse({
        status: 400,
        error: { code: 'INVALID_NOTE', message: 'Text too long.' },
      });

      await sync.sync();

      expect(sync.problems().get('a')).toBe('Text too long.');
      expect(stored().entries[0].pending).toBe('write');
      expect(account.records.has('b')).toBe(true);
    });

    // « Synchronisé à 14:03 » ne doit pas couvrir un document resté ici.
    it('does not stamp the collection synced while a document was refused', async () => {
      check = (document) => (document.key === 'a' ? ['Text too long.'] : []);

      await sync.sync();

      expect(sync.problems().get('a')).toBe('Text too long.');
      expect(sync.phase()).toMatchObject({ kind: 'synced' });
      expect(stored().account?.lastSyncedAt).toBeNull();
    });

    it('does not send what the contract check refuses', async () => {
      check = (document) => (document.key === 'a' ? ['Too long.', 'Bad.'] : []);

      await sync.sync();

      expect(account.writes.map((one) => one.key)).toEqual(['b']);
      expect(sync.problems().get('a')).toBe('Too long. Bad.');
    });

    // Une session expirée en cours de passage n'est pas une panne : il faut se reconnecter.
    it('stops on an expired session during a send, keeping what waits', async () => {
      account.failNext = new HttpErrorResponse({ status: 401 });

      await sync.sync();

      expect(sync.phase()).toEqual({ kind: 'signed-out' });
      expect(account.writes).toHaveLength(1);
      expect(stored().entries.every((one) => one.pending === 'write')).toBe(true);
    });
  });

  describe('joining', () => {
    it('joins at once when the join has nothing to ask', async () => {
      account.seed(record('a', 'from the account', 1));

      await sync.sync();

      expect(stored().account?.serviceUrl).toBe(SERVICE);
      expect(stored().entries).toEqual([entry(note('a', 'from the account'), 1, 'none')]);
    });

    it('sends nothing before the user has seen a join that asks something', async () => {
      seed(notes([entry(note('a'), 0, 'write')]));

      await sync.sync();

      expect(sync.phase()).toEqual({ kind: 'join-needed', plan: ['a'] });
      expect(account.writes).toEqual([]);

      await sync.confirmJoin();

      expect(account.records.has('a')).toBe(true);
      expect(stored().entries[0].pending).toBe('none');
    });

    // La règle d'un chart : envoyer n'est pas une question. Un seul passage rejoint et envoie.
    it('joins and sends in the same pass when what it sends asks nothing', async () => {
      seed(notes([entry(note('a'), 0, 'write')]));

      await engineWith({ ...join, asksNothing: () => true }).sync();

      expect(account.records.has('a')).toBe(true);
      expect(stored().entries).toEqual([entry(note('a'), 1, 'none')]);
      expect(stored().account?.serviceUrl).toBe(SERVICE);
    });

    // Le plan accepté pour un service ne vaut pas pour un autre : le second n'a pas été montré.
    it('asks again when the account service changes, even once confirmed', async () => {
      seed(notes([entry(note('a'), 0, 'write')]));
      await sync.sync();
      await sync.confirmJoin();
      account.records.clear();
      account.writes.length = 0;
      service = 'http://elsewhere:3010';

      await sync.sync();

      expect(sync.phase()).toEqual({ kind: 'join-needed', plan: ['a'] });
      expect(account.writes).toEqual([]);
    });

    it('gives the join the choices made when confirming it, and none when it asked nothing', async () => {
      const received: (string[] | undefined)[] = [];
      const recording = {
        ...join,
        apply: (
          collection: NoteCollection,
          records: readonly NoteRecord[],
          serviceUrl: string,
          now: number,
          choices?: string[],
        ) => {
          received.push(choices);
          return join.apply(collection, records, serviceUrl, now);
        },
      };
      const asking = engineWith(recording);
      seed(notes([entry(note('a'), 0, 'write')]));

      await asking.sync();
      await asking.confirmJoin(['keep a']);

      expect(received).toEqual([['keep a']]);
      expect(account.records.has('a')).toBe(true);

      seed(notes([]));
      await engineWith(recording).sync();

      expect(received).toEqual([['keep a'], undefined]);
    });
  });

  describe('sending without reading', () => {
    beforeEach(() => {
      account.seed(record('a', 'v1', 1));
    });

    it('sends what waits, and reads nothing', async () => {
      seed(notes([entry(note('a', 'here'), 1, 'write', note('a', 'v1'))], { account: JOINED }));

      await sync.send();

      expect(account.writes).toEqual([{ key: 'a', expectedVersion: 1 }]);
      expect(account.listReads).toBe(0);
      expect(stored().entries).toEqual([entry(note('a', 'here'), 2, 'none')]);
      expect(sync.phase()).toEqual({ kind: 'sent', at: expect.any(Number) as unknown });
    });

    // Un envoi n'a rien relu : « synchronisé » le dirait à tort.
    it('does not stamp the collection synced', async () => {
      seed(notes([entry(note('a', 'here'), 1, 'write', note('a', 'v1'))], { account: JOINED }));

      await sync.send();

      expect(stored().account?.lastSyncedAt).toBeNull();
    });

    it('calls nothing when nothing waits', async () => {
      seed(notes([entry(note('a', 'v1'), 1, 'none')], { account: JOINED }));

      await sync.send();

      expect(account.writes).toEqual([]);
      expect(account.listReads).toBe(0);
      expect(sync.phase()).toEqual({ kind: 'idle' });
    });

    // Avant la jonction, ou contre un autre service, c'est une lecture qui décide.
    it.each([
      ['before joining', null],
      ['to another account service', { ...JOINED, serviceUrl: 'http://elsewhere:3010' }],
    ])('sends nothing %s', async (_case, link) => {
      seed(notes([entry(note('b'), 0, 'write')], { account: link }));

      await sync.send();

      expect(account.writes).toEqual([]);
      expect(account.listReads).toBe(0);
      expect(stored().entries[0].pending).toBe('write');
    });

    it('settles a conflict as a read pass does, and sends the result', async () => {
      account.seed(record('a', 'there', 2));
      seed(notes([entry(note('a', 'here'), 1, 'write', note('a', 'v1'))], { account: JOINED }));

      await sync.send();

      expect(account.records.get('a')).toMatchObject({ text: 'there+here', version: 3 });
      expect(account.listReads).toBe(0);
    });

    it('stops on an expired session, keeping what waits', async () => {
      seed(notes([entry(note('a', 'here'), 1, 'write', note('a', 'v1'))], { account: JOINED }));
      account.failNext = new HttpErrorResponse({ status: 401 });

      await sync.send();

      expect(sync.phase()).toEqual({ kind: 'signed-out' });
      expect(stored().entries[0].pending).toBe('write');
    });

    it('reports a failure, keeping what waits', async () => {
      seed(notes([entry(note('a', 'here'), 1, 'write', note('a', 'v1'))], { account: JOINED }));
      account.failNext = new HttpErrorResponse({ status: 503, statusText: 'Service Unavailable' });

      await sync.send();

      expect(sync.phase()).toMatchObject({ kind: 'failed' });
      expect(stored().entries[0].pending).toBe('write');
    });
  });

  describe('passes asked during another', () => {
    beforeEach(() => {
      seed(
        notes([entry(note('a'), 0, 'write'), entry(note('b'), 0, 'write')], { account: JOINED }),
      );
    });

    // Une lecture envoie aussi : un envoi demandé avec elle n'a pas à suivre.
    it('make one more pass, a read if one of them asked for it', async () => {
      let asked = false;
      account.beforeWrite = () => {
        if (asked) return;
        asked = true;
        void sync.send();
        void sync.sync();
        void sync.send();
      };

      await sync.send();

      expect(account.listReads).toBe(1);
      expect(stored().account?.lastSyncedAt).not.toBeNull();
    });

    // Une édition faite pendant l'envoi de son document le laisse en attente : c'est l'envoi
    // demandé ensuite qui la porte.
    it('make one more send when only sends were asked', async () => {
      let asked = false;
      account.beforeWrite = (key) => {
        if (asked || key !== 'a') return;
        asked = true;
        seed({
          ...stored(),
          entries: stored().entries.map((one) =>
            one.document.key === 'a' ? { ...one, document: note('a', 'edited') } : one,
          ),
        });
        void sync.send();
        void sync.send();
      };

      await sync.sync();

      expect(account.listReads).toBe(1);
      expect(account.writes.filter((one) => one.key === 'a')).toHaveLength(2);
      expect(account.records.get('a')).toMatchObject({ text: 'edited' });
      expect(sync.phase()).toMatchObject({ kind: 'sent' });
    });
  });

  it('calls nothing without a session', async () => {
    loggedIn.set(false);
    seed(notes([entry(note('a'), 0, 'write')], { account: JOINED }));

    await sync.sync();

    expect(account.writes).toEqual([]);
    expect(sync.phase()).toEqual({ kind: 'idle' });
  });
});
