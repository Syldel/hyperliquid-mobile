import { TestBed } from '@angular/core/testing';
import { AuthService } from '@auth/auth.service';
import { BehaviorSubject } from 'rxjs';
import { StorageService } from '@storage/storage.service';
import type { LogicalGroup, StrategyRules } from '@syldel/trading-shared-types';
import type { WalletLibrary } from '../domain/library-state.util';
import { documentRules, withBlockRules } from '../models/strategy-document.model';
import { StrategyLibraryService } from './strategy-library.service';

/** Preferences en mémoire — le comportement testé est celui du service, pas du plugin. */
class StorageStub {
  readonly store = new Map<string, unknown>();

  async get<T>(key: string): Promise<T | null> {
    return (this.store.get(key) as T) ?? null;
  }

  async set<T>(key: string, value: T): Promise<void> {
    this.store.set(key, value);
  }
}

const WALLET_A = '0xaaa';
const WALLET_B = '0xbbb';

const filledGroup: LogicalGroup = {
  type: 'logical',
  operator: 'AND',
  conditions: [
    {
      type: 'comparison',
      left: { type: 'price', field: 'close' },
      operator: 'GT',
      right: { type: 'number', value: 1 },
    },
  ],
};

const emptyGroup: LogicalGroup = { type: 'logical', operator: 'AND', conditions: [] };

describe('StrategyLibraryService', () => {
  let service: StrategyLibraryService;
  let storage: StorageStub;
  let address: string | null;
  let ready$: BehaviorSubject<boolean>;

  beforeEach(() => {
    storage = new StorageStub();
    address = WALLET_A;
    ready$ = new BehaviorSubject(true);

    TestBed.configureTestingModule({
      providers: [
        StrategyLibraryService,
        { provide: StorageService, useValue: storage },
        { provide: AuthService, useValue: { currentAddress: () => address, ready$ } },
      ],
    });

    service = TestBed.inject(StrategyLibraryService);
  });

  it('creates, exposes and reloads a document', async () => {
    const created = await service.create('Breakout');

    expect(created.id).toMatch(/^st_/);
    expect(created.schemaVersion).toBe(2);
    expect(service.documents()).toEqual([created]);

    const reloaded = await service.load();
    expect(reloaded).toEqual([created]);
  });

  it('scopes the library by wallet address', async () => {
    await service.create('For A');

    address = WALLET_B;
    expect(await service.load()).toEqual([]);

    await service.create('For B');
    expect(service.documents().map((d) => d.name)).toEqual(['For B']);

    address = WALLET_A;
    expect((await service.load()).map((d) => d.name)).toEqual(['For A']);
  });

  /**
   * Ce test disait l'inverse : il actait qu'une écriture sans wallet ne faisait
   * rien, **en silence**. `create` rendait alors un document que l'appelant
   * annonçait comme enregistré, et qui n'existait nulle part. Ce qui n'a pas
   * changé, c'est que rien n'est écrit ; ce qui change, c'est qu'on le dit.
   */
  it('refuses to write when no wallet is selected, rather than pretending', async () => {
    address = null;

    await expect(service.create('Orphan')).rejects.toThrow(/wallet/i);
    expect(storage.store.size).toBe(0);
  });

  // Corollaire : la liste en mémoire ne doit pas annoncer un changement que le
  // stockage n'a pas pris. Elle est la source de `getById`, donc de ce que la
  // watchlist affiche.
  it('does not report in memory a change it could not persist', async () => {
    const created = await service.create('Breakout');
    address = null;

    await expect(service.save({ ...created, name: 'Renamed' }, created)).rejects.toThrow();

    expect(service.documents().map((document) => document.name)).toEqual(['Breakout']);
  });

  /**
   * `currentAddress()` vaut `null` dans deux situations sans rapport : la
   * session n'est pas encore restaurée, ou personne n'est connecté. Répondre
   * « aucune stratégie » dans le premier cas est un mensonge qui ressemble à
   * une réponse — la bibliothèque paraissait vide le temps d'un battement,
   * juste après une reprise de session.
   */
  it('waits for the session to be restored before answering', async () => {
    await service.create('Breakout');

    ready$.next(false);
    address = null;

    let answered = false;
    const pending = service.load().then((documents) => {
      answered = true;
      return documents;
    });

    // Laisse tourner la file de micro-tâches : sans attente, `load` aurait
    // déjà répondu « aucune stratégie » ici.
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(answered).toBe(false);

    // La restauration aboutit : l'adresse arrive, et la réponse avec elle.
    address = WALLET_A;
    ready$.next(true);

    expect((await pending).map((document) => document.name)).toEqual(['Breakout']);
  });

  // Session restaurée et toujours pas de wallet : il n'y a pas de bibliothèque
  // à montrer — surtout pas celle du wallet précédent.
  it('drops the documents of the previous wallet when none is selected', async () => {
    await service.create('Breakout');
    expect(service.documents()).toHaveLength(1);

    address = null;

    expect(await service.load()).toEqual([]);
    expect(service.documents()).toEqual([]);
  });

  // « + » puis « Cancel » laissait une « New strategy » vide, envoyée au compte.
  it('drafts a new strategy without storing anything until it is saved', async () => {
    const draft = await service.draft('  Breakout  ');
    expect(draft.name).toBe('Breakout');
    expect(service.documents()).toEqual([]);
    expect(storage.store.size).toBe(0);

    await service.save(draft, null);
    expect(service.documents().map((document) => document.id)).toEqual([draft.id]);
  });

  it('refuses a draft without a wallet, before any work goes into it', async () => {
    address = null;
    await expect(service.draft('Orphan')).rejects.toThrow(/wallet/i);
  });

  it('updates an existing document in place and bumps updatedAt', async () => {
    const created = await service.create('Draft');
    const rules: StrategyRules = { long: { entry: filledGroup } };

    const { document: saved } = await service.save(
      { ...created, name: '  Renamed  ', block: withBlockRules(created.block, rules) },
      created,
    );

    expect(service.documents()).toHaveLength(1);
    expect(saved.name).toBe('Renamed');
    expect(documentRules(saved)).toEqual(rules);
    expect(saved.updatedAt).toBeGreaterThanOrEqual(created.updatedAt);
    expect(saved.createdAt).toBe(created.createdAt);
  });

  // Décision « brouillon autorisé » : enregistrer n'échoue jamais, mais une
  // branche restée vide n'est pas écrite.
  it('saves an incomplete strategy, pruning the branches left empty', async () => {
    const created = await service.create('Draft');

    const { document: saved } = await service.save(
      {
        ...created,
        block: withBlockRules(created.block, {
          long: { entry: filledGroup, exit: emptyGroup },
          short: { entry: emptyGroup },
        }),
      },
      created,
    );

    expect(saved.block.short).toBeUndefined();
    expect(saved.block.long!.signals!.entry).toBe(filledGroup);
    expect('exit' in saved.block.long!.signals!).toBe(false);
  });

  it('never lowers a schemaVersion written by a newer build', async () => {
    const created = await service.create('From the future');

    const { document: saved } = await service.save({ ...created, schemaVersion: 7 }, created);
    expect(saved.schemaVersion).toBe(7);
  });

  it('duplicates under a fresh id without touching the source', async () => {
    const source = await service.create('Original', {
      exitBehavior: 'NEVER',
      long: { signals: { enabled: true, entry: filledGroup } },
    });

    const copy = await service.duplicate(source.id);

    expect(copy).not.toBeNull();
    expect(copy!.id).not.toBe(source.id);
    expect(copy!.name).toBe('Original (copy)');
    expect(copy!.block).toEqual(source.block);
    expect(service.getById(source.id)!.name).toBe('Original');
  });

  // Une copie de la marketplace dupliquée devient un document de l'utilisateur : elle part sans
  // l'origine, que l'original garde — le compte refuserait de la créer avec.
  it('duplicates a marketplace copy without its origin, which the source keeps', async () => {
    const origin = {
      publishedId: 'pub_5b0e7c1a-2f3d-4e8b-9a6c-1d2e3f4a5b6c',
      version: 2,
      name: 'Original',
      author: 'rabby_01',
    };
    const source = await service.create('Original');
    // Comme le compte la range : `save` n'écrit jamais d'origine.
    await service.update(address!, (library) => ({
      ...library,
      entries: library.entries.map((entry) => ({
        ...entry,
        document: { ...entry.document, forkedFrom: origin },
      })),
    }));

    const copy = await service.duplicate(source.id);

    expect(copy).not.toHaveProperty('forkedFrom');
    expect(service.getById(copy!.id)).not.toHaveProperty('forkedFrom');
    expect(service.getById(source.id)!.forkedFrom).toEqual(origin);
  });

  it('returns null when duplicating an unknown id', async () => {
    expect(await service.duplicate('nope')).toBeNull();
  });

  it('renames and removes', async () => {
    const created = await service.create('Old name');

    await service.rename(created.id, 'New name');
    expect(service.getById(created.id)!.name).toBe('New name');

    // Le document d'avant n'est plus celui qui est rangé : on ne supprime que ce qu'on a lu.
    expect(await service.remove(created)).toBe(false);
    expect(await service.remove(service.getById(created.id)!)).toBe(true);
    expect(service.documents()).toEqual([]);
    expect(await service.load()).toEqual([]);
  });

  it('leaves other wallets untouched when persisting', async () => {
    await service.create('For A');

    address = WALLET_B;
    await service.load();
    await service.create('For B');

    const all = storage.store.get('strategy_library') as Record<string, WalletLibrary>;
    expect(all[WALLET_A].entries).toHaveLength(1);
    expect(all[WALLET_B].entries).toHaveLength(1);
  });

  // Une écriture qui relirait l'état d'avant celle en cours effacerait celle-ci sans un mot.
  it('keeps every write when two are made at once', async () => {
    await Promise.all([service.create('First'), service.create('Second')]);

    expect(service.documents().map((d) => d.name)).toEqual(['First', 'Second']);
    expect((await service.load()).map((d) => d.name)).toEqual(['First', 'Second']);
  });

  it('marks each document written here as a change to send to the account', async () => {
    const created = await service.create('Breakout');

    expect(service.library()!.entries).toEqual([{ document: created, base: 0, pending: 'write' }]);
  });

  /**
   * Rangé sur le compte, un document supprimé ici reste rangé, caché, jusqu'à ce que le compte ait
   * pris la suppression : l'oublier tout de suite le ferait revenir au passage suivant.
   */
  it('hides a document already on the account until its deletion is sent', async () => {
    const created = await service.create('On the account');
    await service.update(WALLET_A, (library) => ({
      ...library,
      entries: [{ document: created, base: 3, pending: 'none' }],
    }));

    await service.remove(created);

    expect(service.documents()).toEqual([]);
    expect(service.getById(created.id)).toBeUndefined();
    expect(service.library()!.entries).toEqual([{ document: created, base: 3, pending: 'delete' }]);
  });

  // Lier une paire demande la version du compte : `getById` ne la porte pas.
  it('gives a document with the account version it rests on, and none once deleted here', async () => {
    const created = await service.create('On the account');
    await service.update(WALLET_A, (library) => ({
      ...library,
      entries: [{ document: created, base: 3, pending: 'none' }],
    }));

    expect(service.entryOf(created.id)).toEqual({ document: created, base: 3, pending: 'none' });

    await service.remove(created);
    expect(service.entryOf(created.id)).toBeUndefined();
  });

  it('tells the synchronisation which wallet a gesture changed, and only when it changed something', async () => {
    const changed: string[] = [];
    service.localChanges$.subscribe((address) => changed.push(address));

    const created = await service.create('Breakout');
    await service.remove({ ...created, id: 'st_unknown' });
    await service.importMissing([created]);

    expect(changed).toEqual([WALLET_A]);
  });

  // Une synchronisation commencée pour un wallet n'écrit jamais dans celui choisi entre-temps.
  it('writes to the wallet it is given, and shows it only if it is the current one', async () => {
    await service.create('For A');

    await service.update(WALLET_B, (library) => ({ ...library, journal: [] }));
    expect(service.documents().map((d) => d.name)).toEqual(['For A']);

    const all = storage.store.get('strategy_library') as Record<string, WalletLibrary>;
    expect(all[WALLET_B]).toEqual({
      format: 2,
      entries: [],
      account: null,
      journal: [],
      journalReadAt: 0,
    });
  });

  describe('documents of schema version 1', () => {
    const V1 = {
      id: 'st_v1',
      name: 'HMA 9X21',
      rules: { long: { entry: filledGroup } },
      createdAt: 1,
      updatedAt: 2,
      schemaVersion: 1,
    };

    it('reads a version 1 document as its block, its rules switched on', async () => {
      storage.store.set('strategy_library', { [WALLET_A]: [V1] });

      const [document] = await service.load();

      expect(document?.block).toEqual({
        exitBehavior: 'STRATEGY_SIGNAL',
        long: { signals: { enabled: true, entry: filledGroup } },
      });
      expect(document?.schemaVersion).toBe(2);
    });

    // Lire n'est pas écrire : la forme 2 n'atteint le stockage qu'à la prochaine écriture.
    it('writes nothing while reading', async () => {
      storage.store.set('strategy_library', { [WALLET_A]: [V1] });

      await service.load();

      expect(
        (storage.store.get('strategy_library') as Record<string, unknown[]>)[WALLET_A],
      ).toEqual([V1]);
    });

    it('stores it in the current shape at the next write', async () => {
      storage.store.set('strategy_library', { [WALLET_A]: [V1] });
      await service.load();

      await service.create('Another');

      const stored = (storage.store.get('strategy_library') as Record<string, WalletLibrary>)[
        WALLET_A
      ];
      expect(stored.entries[0].document).toMatchObject({ id: 'st_v1', schemaVersion: 2 });
      expect('rules' in stored.entries[0].document).toBe(false);
    });

    // L'écarter, c'était l'effacer du stockage à la prochaine écriture, sans que personne l'ait vu.
    it('refuses loudly an entry it cannot read, and leaves the library untouched', async () => {
      const unreadable = { id: 'st_x', name: 'Mangled' };
      storage.store.set('strategy_library', { [WALLET_A]: [V1, unreadable] });

      await expect(service.load()).rejects.toThrow(
        'Strategy library entry 2 ("Mangled") has neither a block nor rules',
      );
      expect(
        (storage.store.get('strategy_library') as Record<string, unknown[]>)[WALLET_A],
      ).toEqual([V1, unreadable]);
    });
  });
});

describe('StrategyLibraryService.importMissing', () => {
  let service: StrategyLibraryService;
  let storage: StorageStub;

  beforeEach(() => {
    storage = new StorageStub();

    TestBed.configureTestingModule({
      providers: [
        StrategyLibraryService,
        { provide: StorageService, useValue: storage },
        {
          provide: AuthService,
          useValue: { currentAddress: () => WALLET_A, ready$: new BehaviorSubject(true) },
        },
      ],
    });

    service = TestBed.inject(StrategyLibraryService);
  });

  const imported = {
    id: 's1',
    name: 'Recovered',
    block: { exitBehavior: 'STRATEGY_SIGNAL' as const },
    createdAt: 1,
    updatedAt: 1,
    schemaVersion: 2,
  };

  it('adds documents that are not there yet', async () => {
    expect(await service.importMissing([imported])).toHaveLength(1);
    expect(service.getById('s1')!.name).toBe('Recovered');
  });

  // Rejouer la migration ne doit pas écraser une stratégie éditée entre-temps.
  it('never overwrites an existing id, and writes nothing when all are known', async () => {
    await service.importMissing([imported]);
    await service.rename('s1', 'Edited since');

    expect(await service.importMissing([imported])).toEqual([]);
    expect(service.getById('s1')!.name).toBe('Edited since');
    expect(service.documents()).toHaveLength(1);
  });
});
