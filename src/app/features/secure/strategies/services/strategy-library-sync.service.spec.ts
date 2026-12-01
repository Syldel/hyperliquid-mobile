import { HttpErrorResponse } from '@angular/common/http';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { AuthService } from '@auth/auth.service';
import { ConfigService } from '@services/config.service';
import { StrategyLibraryApiService } from '@services/strategy-library-api.service';
import { StorageService } from '@storage/storage.service';
import { MAX_STRATEGY_NAME_LENGTH } from '@syldel/trading-shared-types';
import { BehaviorSubject } from 'rxjs';
import {
  FakeStrategyLibraryApi,
  strategyRecord,
} from '../../../../shared/testing/fake-strategy-library-api';
import type { LibraryEntry, WalletLibrary } from '../domain/library-state.util';
import type { StrategyDocument } from '../models/strategy-document.model';
import { StrategyLibrarySyncService } from './strategy-library-sync.service';
import { StrategyLibraryService } from './strategy-library.service';

/**
 * La synchronisation de bout en bout, contre un compte qui répond comme `nest-mongo-user`
 * (`FakeStrategyLibraryApi`, copié du serveur). Les règles document par document sont éprouvées
 * dans `library-sync.util.spec.ts` ; ici, leur enchaînement : quand ça part, ce qui part, et que
 * rien ne se perd quand ça casse.
 */

class StorageStub {
  readonly store = new Map<string, unknown>();
  async get<T>(key: string): Promise<T | null> {
    return (structuredClone(this.store.get(key)) as T) ?? null;
  }
  async set<T>(key: string, value: T): Promise<void> {
    this.store.set(key, structuredClone(value));
  }
}

const WALLET = '0xaaa';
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

const http = (status: number) => new HttpErrorResponse({ status, url: 'fake' });

describe('StrategyLibrarySyncService', () => {
  let api: FakeStrategyLibraryApi;
  let library: StrategyLibraryService;
  let sync: StrategyLibrarySyncService;
  let loggedIn: ReturnType<typeof signal<boolean>>;
  let config: { userServiceUrl: string };

  beforeEach(() => {
    api = new FakeStrategyLibraryApi();
    loggedIn = signal(true);
    config = { userServiceUrl: SERVICE };

    TestBed.configureTestingModule({
      providers: [
        { provide: StorageService, useValue: new StorageStub() },
        {
          provide: AuthService,
          useValue: {
            currentAddress: signal(WALLET),
            isLoggedIn: loggedIn,
            ready$: new BehaviorSubject(true),
          },
        },
        { provide: ConfigService, useValue: config },
        { provide: StrategyLibraryApiService, useValue: api },
      ],
    });

    library = TestBed.inject(StrategyLibraryService);
    sync = TestBed.inject(StrategyLibrarySyncService);
  });

  /** Une bibliothèque qui a déjà rejoint le compte, et ce que le compte range d'elle. */
  async function joinedWith(...entries: LibraryEntry[]): Promise<void> {
    const stored: WalletLibrary = {
      format: 2,
      entries,
      account: { serviceUrl: SERVICE, joinedAt: 1, lastSyncedAt: null },
      journal: [],
      journalReadAt: 0,
    };
    await library.update(WALLET, () => stored);
    for (const entry of entries) {
      if (entry.base > 0) api.records.push(strategyRecord(entry.document, entry.base));
    }
  }

  const entries = () => library.library()!.entries;
  const writes = () => api.calls.filter((call) => call.method !== 'GET');

  describe('without a token', () => {
    it('sends nothing, and keeps the change waiting here', async () => {
      loggedIn.set(false);

      await library.create('Offline');
      await sync.sync();

      expect(api.calls).toEqual([]);
      expect(entries()[0].pending).toBe('write');
    });

    it('sends what waits as soon as a token arrives', async () => {
      loggedIn.set(false);
      await joinedWith();
      const created = await library.create('Built offline');

      loggedIn.set(true);
      TestBed.tick();
      await sync.sync();

      expect(api.find(created.id)?.version).toBe(1);
      expect(entries()).toEqual([{ document: created, base: 1, pending: 'none' }]);
    });
  });

  describe('joining the account', () => {
    it('joins on its own when it would send nothing, and brings the account here', async () => {
      api.records.push(strategyRecord(doc('st_pc', 'From the PC'), 2));

      await sync.sync();

      expect(library.documents()).toEqual([doc('st_pc', 'From the PC')]);
      expect(library.library()!.account?.serviceUrl).toBe(SERVICE);
      expect(sync.phase()).toMatchObject({ kind: 'synced' });
    });

    // Décidé le 2026-11-23 : la bibliothèque d'un appareil rejoint le compte de façon explicite.
    it('waits for the user to see the plan before sending anything', async () => {
      loggedIn.set(false);
      await library.create('On this phone');
      loggedIn.set(true);

      await sync.sync();

      expect(writes()).toEqual([]);
      expect(library.library()!.account).toBeNull();
      expect(sync.phase()).toEqual({
        kind: 'join-needed',
        plan: { local: [{ name: 'On this phone', outcome: 'added' }], fromAccount: [] },
      });
    });

    it('sends the library once the user confirms', async () => {
      loggedIn.set(false);
      const created = await library.create('On this phone');
      loggedIn.set(true);
      await sync.sync();

      await sync.confirmJoin();

      expect(api.find(created.id)?.version).toBe(1);
      expect(entries()).toEqual([{ document: created, base: 1, pending: 'none' }]);
      expect(library.library()!.journal[0]).toMatchObject({ kind: 'joined' });
    });
  });

  describe('sending what waits', () => {
    it('sends an edit with the version it rests on', async () => {
      await joinedWith({ document: doc('st_a', 'Before'), base: 1, pending: 'none' });

      const saved = await library.save(doc('st_a', 'After'));
      await sync.sync();

      expect(api.calls).toContainEqual({ method: 'PUT', id: 'st_a', expectedVersion: 1 });
      expect(api.find('st_a')).toMatchObject({ name: 'After', version: 2 });
      expect(entries()).toEqual([{ document: saved, base: 2, pending: 'none' }]);
      expect(library.library()!.account!.lastSyncedAt).not.toBeNull();
    });

    it('sends a deletion, and forgets the document once the account has taken it', async () => {
      await joinedWith({ document: doc('st_a'), base: 3, pending: 'none' });

      await library.remove('st_a');
      await sync.sync();

      expect(api.calls).toContainEqual({ method: 'DELETE', id: 'st_a', expectedVersion: 3 });
      expect(api.find('st_a')).toMatchObject({ version: 4, deletedAt: expect.any(String) });
      expect(entries()).toEqual([]);
    });

    // Deux passages à la fois enverraient deux fois la même écriture, le second prenant un `409`.
    it('never sends the same write twice when passes are asked for at once', async () => {
      await joinedWith();

      await library.create('Once');
      await Promise.all([sync.sync(), sync.sync(), sync.sync()]);

      expect(writes()).toHaveLength(1);
    });

    it('sends the version as it is now when it was edited during its send', async () => {
      await joinedWith({ document: doc('st_a', 'v1'), base: 1, pending: 'none' });
      api.beforeAnswer = async (call) => {
        if (call.method !== 'PUT') return;
        api.beforeAnswer = null;
        await library.save(doc('st_a', 'Edited during the send'));
      };
      await library.save(doc('st_a', 'Sent'));

      await sync.sync();

      expect(api.find('st_a')).toMatchObject({ name: 'Edited during the send', version: 3 });
      expect(entries()[0]).toMatchObject({ base: 3, pending: 'none' });
    });

    // Oubliée ici seulement, la création rangée par le compte reviendrait au passage suivant.
    it('sends the deletion of a creation deleted during its send', async () => {
      await joinedWith();
      loggedIn.set(false);
      const created = await library.create('Short-lived');
      loggedIn.set(true);
      api.beforeAnswer = async (call) => {
        if (call.method !== 'PUT') return;
        api.beforeAnswer = null;
        await library.remove(created.id);
      };

      await sync.sync();

      expect(api.find(created.id)?.deletedAt).not.toBeNull();
      expect(entries()).toEqual([]);
    });

    it('checks a document against the contract before sending it, and names the refusal', async () => {
      await joinedWith();
      loggedIn.set(false);
      const tooLong = await library.create('x'.repeat(MAX_STRATEGY_NAME_LENGTH + 1));
      const fine = await library.create('Fine');
      loggedIn.set(true);

      await sync.sync();

      expect(writes().map((call) => call.id)).toEqual([fine.id]);
      expect(sync.problems().get(tooLong.id)).toMatch(/at most 120 characters/);
      expect(entries().find((e) => e.document.id === tooLong.id)?.pending).toBe('write');
    });
  });

  describe('a disagreement with the account', () => {
    it('lets the account version keep the id, and keeps this one as a copy sent as new', async () => {
      await joinedWith({ document: doc('st_a', 'v1'), base: 1, pending: 'none' });
      api.writeElsewhere(doc('st_a', 'Changed on the PC'));

      await library.save(doc('st_a', 'Changed on the phone'));
      await sync.sync();

      const names = library.documents().map((d) => d.name);
      expect(names[0]).toBe('Changed on the PC');
      expect(names[1]).toMatch(/^Changed on the phone \(conflict .+\)$/);
      expect(api.records.map((r) => r.name)).toEqual(names);
      expect(entries().every((e) => e.pending === 'none')).toBe(true);
      expect(library.library()!.journal.map((e) => e.kind)).toContain('kept-as-copy');
    });

    it('takes a newer version from the account when nothing waits here', async () => {
      await joinedWith({ document: doc('st_a', 'v1'), base: 1, pending: 'none' });
      api.writeElsewhere(doc('st_a', 'From the PC'));

      await sync.sync();

      expect(library.documents()).toEqual([doc('st_a', 'From the PC')]);
      expect(sync.phase()).toMatchObject({ kind: 'synced' });
      expect(library.library()!.journal.map((event) => event.kind)).toEqual([
        'updated-from-account',
      ]);
    });

    it('removes here a strategy deleted on another device', async () => {
      await joinedWith({ document: doc('st_a'), base: 1, pending: 'none' });
      api.deleteElsewhere('st_a');

      await sync.sync();

      expect(library.documents()).toEqual([]);
    });

    it('does not apply a deletion of a strategy changed elsewhere, and brings it back', async () => {
      await joinedWith({ document: doc('st_a', 'v1'), base: 1, pending: 'none' });
      api.writeElsewhere(doc('st_a', 'Still wanted on the PC'));

      await library.remove('st_a');
      await sync.sync();

      expect(library.documents()).toEqual([doc('st_a', 'Still wanted on the PC')]);
      expect(api.find('st_a')?.deletedAt).toBeNull();
    });

    // La réponse d'une écriture acceptée s'était perdue : la renvoyer rencontre sa propre version.
    it('keeps no copy when the account already holds the same content', async () => {
      await joinedWith();
      loggedIn.set(false);
      const created = await library.create('Sent twice');
      loggedIn.set(true);
      api.writeElsewhere(created);

      await sync.sync();

      expect(library.documents()).toEqual([created]);
      expect(entries()[0]).toMatchObject({ base: 1, pending: 'none' });
    });
  });

  describe('when it breaks', () => {
    it('keeps the change waiting and says the service could not be reached', async () => {
      await joinedWith({ document: doc('st_a', 'v1'), base: 1, pending: 'none' });
      loggedIn.set(false);
      await library.save(doc('st_a', 'Edited'));
      loggedIn.set(true);
      api.failNext(http(0));

      await sync.sync();

      expect(sync.phase()).toEqual({
        kind: 'failed',
        message: 'The user service could not be reached.',
      });
      expect(entries()[0].pending).toBe('write');

      await sync.sync();
      expect(api.find('st_a')).toMatchObject({ name: 'Edited', version: 2 });
    });

    // Un `401` ne déconnecte pas (le modèle de session) : il demande de se reconnecter.
    it('asks to sign in again on a refused token, and keeps the change waiting', async () => {
      await joinedWith({ document: doc('st_a', 'v1'), base: 1, pending: 'none' });
      loggedIn.set(false);
      await library.save(doc('st_a', 'Edited'));
      loggedIn.set(true);
      api.failNext(http(401));

      await sync.sync();

      expect(sync.phase()).toEqual({ kind: 'signed-out' });
      expect(entries()[0].pending).toBe('write');
    });

    it('stops on a failure while sending, keeping what was not sent', async () => {
      await joinedWith();
      loggedIn.set(false);
      await library.create('First');
      await library.create('Second');
      loggedIn.set(true);
      api.failNext(http(500), 'PUT');

      await sync.sync();

      expect(sync.phase()).toEqual({ kind: 'failed', message: 'The user service answered 500.' });
      expect(writes()).toHaveLength(1);
      expect(entries().every((e) => e.pending === 'write')).toBe(true);
    });
  });

  describe('strategies the account no longer has', () => {
    beforeEach(async () => {
      await joinedWith({ document: doc('st_a', 'Old'), base: 2, pending: 'none' });
      api.purge('st_a');
      await sync.sync();
    });

    // Un compte vide ou remplacé ressemble trait pour trait à une trace purgée : on demande.
    it('lists them and leaves them untouched', () => {
      expect(sync.missing()).toEqual([doc('st_a', 'Old')]);
      expect(library.documents()).toEqual([doc('st_a', 'Old')]);
    });

    it('removes them here when the user says so', async () => {
      await sync.resolveMissing('remove');

      expect(library.documents()).toEqual([]);
      expect(sync.missing()).toEqual([]);
    });

    it('sends them back to the account when the user says so', async () => {
      await sync.resolveMissing('send-back');

      expect(api.find('st_a')).toMatchObject({ name: 'Old', version: 1 });
      expect(entries()[0]).toMatchObject({ base: 1, pending: 'none' });
    });
  });

  /**
   * Passer l'app du service de développement à celui de production : sans cette règle, le compte
   * vide de production aurait fait retirer ici tout ce qui avait été synchronisé avec l'autre.
   */
  it('asks to join again when the user service changed, and removes nothing', async () => {
    await joinedWith({ document: doc('st_a', 'Synced with dev'), base: 4, pending: 'none' });
    config.userServiceUrl = 'https://user.example';
    api.records = [];

    await sync.sync();

    expect(library.documents()).toEqual([doc('st_a', 'Synced with dev')]);
    expect(sync.phase()).toMatchObject({ kind: 'join-needed' });
    expect(writes()).toEqual([]);
  });
});
