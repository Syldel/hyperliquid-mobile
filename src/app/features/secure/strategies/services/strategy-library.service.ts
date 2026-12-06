import { computed, inject, Injectable, signal } from '@angular/core';
import { AuthService } from '@auth/auth.service';
import { StorageService } from '@storage/storage.service';
import { filter, firstValueFrom, Subject } from 'rxjs';
import {
  liveDocuments,
  readWalletLibrary,
  withJournalRead,
  withLocalWrite,
  type LibraryEntry,
  type WalletLibrary,
} from '../domain/library-state.util';
import { applyRemoval, applySave, type SaveOutcome } from '../domain/library-sync.util';
import { pruneEmptyRuleBranches } from '../domain/strategy-tree.ops';
import {
  documentRules,
  emptyBlock,
  STRATEGY_DOCUMENT_SCHEMA_VERSION,
  withBlockRules,
  withoutOrigin,
  type StrategyBlock,
  type StrategyDocument,
} from '../models/strategy-document.model';

/**
 * ============================================================================
 * 📚 STRATEGY LIBRARY
 * Bibliothèque unique des stratégies construites dans l'app.
 *
 * Scopée par adresse de wallet, même patron de stockage que `WatchlistService`
 * (`Record<address, …>` dans un seul enregistrement Preferences) : les
 * stratégies finissent sur des paires du bot, elles-mêmes rattachées à un
 * compte.
 *
 * Point structurant : une stratégie vit **ici et nulle part ailleurs**. Un
 * chart de la watchlist n'en garde qu'une référence (`strategyId`), jamais une
 * copie — modifier une stratégie la met à jour partout où elle est attachée,
 * plutôt que de laisser des copies diverger en silence.
 *
 * **Local d'abord, synchronisée avec le compte** (étape 5c, 2026-12-01) :
 * chaque document garde la version du compte sur laquelle il repose et ce qui
 * reste à envoyer (`library-state.util.ts`). Les gestes d'ici n'appellent
 * jamais le réseau : ils écrivent, et `localChanges$` prévient
 * `StrategyLibrarySyncService`, qui envoie quand il y a un jeton.
 * ============================================================================
 */

/**
 * Rangé tel quel, par wallet : le format 2 (`WalletLibrary`), ou la liste nue du format 1, qui y
 * dort jusqu'à la prochaine écriture — voir `readWalletLibrary`.
 */
type StrategyLibraryStorage = Record<string, unknown>;

@Injectable({ providedIn: 'root' })
export class StrategyLibraryService {
  private readonly storage = inject(StorageService);
  private readonly auth = inject(AuthService);

  /** La bibliothèque du wallet courant, telle que le stockage l'a prise. */
  private readonly _state = signal<{ address: string; library: WalletLibrary } | null>(null);

  /** La bibliothèque entière du wallet courant, état de synchronisation compris. */
  readonly library = computed(() => this._state()?.library ?? null);

  /** Les documents à montrer : une suppression pas encore prise par le compte n'en fait plus partie. */
  readonly documents = computed(() => {
    const library = this.library();
    return library ? liveDocuments(library) : [];
  });

  /** L'adresse du wallet dont un geste d'ici vient de changer la bibliothèque. */
  readonly localChanges$ = new Subject<string>();

  private readonly STORAGE_KEY = 'strategy_library';

  /**
   * Les accès au stockage, un à la fois. La synchronisation écrit pendant que l'utilisateur
   * édite : deux écritures qui reliraient le même état écriraient chacune sa version, et la
   * seconde effacerait la première sans un mot. Chacune relit donc ce que la précédente a rangé.
   */
  private queue: Promise<unknown> = Promise.resolve();

  /**
   * Adresse du wallet une fois la session restaurée.
   *
   * `currentAddress()` vaut `null` dans deux situations qui n'ont rien à voir :
   * la restauration n'a pas encore eu lieu (`AuthService.restoreSession` lit le
   * stockage de façon asynchrone), ou personne n'est connecté. Les confondre
   * faisait répondre « aucune stratégie » pendant le battement qui suit une
   * reprise de session — un mensonge qui ressemble à une réponse, et qu'aucun
   * écran ne pouvait distinguer d'une bibliothèque réellement vide.
   *
   * Même distinction que `pair-strategy-status.util.ts` fait entre « pas de
   * shortname » et « catalogue pas encore arrivé » : tant que la source n'a pas
   * répondu, on ne conclut pas.
   */
  async walletAddress(): Promise<string | null> {
    await firstValueFrom(this.auth.ready$.pipe(filter(Boolean)));
    return this.auth.currentAddress();
  }

  async load(): Promise<StrategyDocument[]> {
    const address = await this.walletAddress();

    // Pas de wallet : il n'y a pas de bibliothèque à montrer, et surtout pas
    // celle du wallet précédent — la garder laissait `getById` la servir à la
    // watchlist.
    if (!address) {
      this._state.set(null);
      return [];
    }

    const library = await this.read(address);
    if (this.auth.currentAddress() === address) this._state.set({ address, library });
    return liveDocuments(library);
  }

  getById(id: string): StrategyDocument | undefined {
    return this.documents().find((document) => document.id === id);
  }

  /**
   * Un document **avec son état de synchronisation** : la version du compte sur laquelle il repose,
   * et ce qui attend. Ce qu'il faut pour lier une paire à un document (`linkableProvenance`), qui
   * ne nomme qu'une version que le compte range. Une suppression en attente n'en est plus un, comme
   * pour `getById`.
   */
  entryOf(id: string): LibraryEntry | undefined {
    return this.library()?.entries.find(
      (entry) => entry.document.id === id && entry.pending !== 'delete',
    );
  }

  /** La bibliothèque rangée pour `address`, relue après les écritures en cours. */
  read(address: string): Promise<WalletLibrary> {
    return this.enqueue(async () => readWalletLibrary((await this.readAll())[address]));
  }

  /**
   * Applique `change` à la bibliothèque rangée pour `address` — relue, jamais prise en mémoire —
   * puis l'écrit. L'écran ne l'apprend **qu'après** l'écriture : annoncer en mémoire un changement
   * que le stockage n'a pas pris serait un mensonge, et `getById` sert la watchlist depuis là.
   *
   * L'adresse est donnée, pas lue : une synchronisation commencée pour un wallet n'écrit jamais
   * dans celui qu'on aurait choisi entre-temps.
   */
  update(
    address: string,
    change: (library: WalletLibrary) => WalletLibrary,
  ): Promise<WalletLibrary> {
    return this.enqueue(async () => {
      const all = await this.readAll();
      const current = readWalletLibrary(all[address]);
      const next = change(current);
      if (next === current) return current;
      all[address] = next;
      await this.storage.set(this.STORAGE_KEY, all);
      if (this.auth.currentAddress() === address) this._state.set({ address, library: next });
      return next;
    });
  }

  /** Le journal de la synchronisation a été ouvert. Rien à envoyer : ce n'est pas un geste sur un document. */
  async markJournalRead(): Promise<void> {
    const address = await this.walletAddress();
    if (address) await this.update(address, (library) => withJournalRead(library, Date.now()));
  }

  /**
   * Ajoute les documents dont l'`id` est encore absent, sans jamais écraser un
   * document existant.
   *
   * Destinée à la reprise de données (`migrateLegacyWatchlistStrategies`) :
   * relancer la migration ne doit pas remplacer une stratégie que
   * l'utilisateur aurait éditée entre-temps. Ne réécrit rien si tout est déjà
   * présent.
   */
  async importMissing(documents: readonly StrategyDocument[]): Promise<StrategyDocument[]> {
    let added: StrategyDocument[] = [];
    // Jugé sur ce qui est rangé, pas sur ce que l'écran a chargé : `withLocalWrite` remplace un
    // `id` connu, et une liste en mémoire en retard l'aurait laissé écraser.
    await this.writeHere((library) => {
      const known = new Set(liveDocuments(library).map((document) => document.id));
      added = documents.filter((document) => !known.has(document.id));
      return added.reduce((next, document) => withLocalWrite(next, document), library);
    });
    return added;
  }

  /**
   * Une stratégie neuve, **sans rien écrire** : elle n'existe qu'à son premier enregistrement
   * (`save`, lue `null`). Lève sans wallet, avant qu'on y travaille pour rien.
   */
  async draft(name: string, block: StrategyBlock = emptyBlock()): Promise<StrategyDocument> {
    await this.requireAddress();
    const now = Date.now();
    return {
      id: generateStrategyId(),
      name: name.trim(),
      block,
      createdAt: now,
      updatedAt: now,
      schemaVersion: STRATEGY_DOCUMENT_SCHEMA_VERSION,
    };
  }

  /** Crée et persiste une stratégie neuve, éventuellement pré-remplie. */
  async create(name: string, block: StrategyBlock = emptyBlock()): Promise<StrategyDocument> {
    const document = await this.draft(name, block);

    await this.writeHere((library) => withLocalWrite(library, document));
    return document;
  }

  /**
   * Enregistre une stratégie éditée. N'échoue jamais sur une stratégie
   * incomplète : un brouillon est sauvegardable, seule sa mise en service
   * (attacher à un chart, envoyer au bot) exige une validation.
   *
   * `schemaVersion` n'est jamais rabaissé : un document ouvert depuis un build
   * plus récent conserve le sien, pour continuer à se déclarer honnêtement
   * comme potentiellement au-delà de ce que ce build sait interpréter.
   *
   * `read` est ce dont l'édition est partie — lu, ou rendu par l'enregistrement précédent ; `null`
   * pour un document neuf (`draft`). Obligatoire : sans lui, une version arrivée d'un autre
   * appareil pendant l'édition serait écrasée sans un mot. Voir `applySave`.
   */
  async save(document: StrategyDocument, read: StrategyDocument | null): Promise<SaveOutcome> {
    const updated: StrategyDocument = {
      ...document,
      name: document.name.trim(),
      block: withBlockRules(document.block, pruneEmptyRuleBranches(documentRules(document))),
      updatedAt: Date.now(),
      schemaVersion: Math.max(document.schemaVersion, STRATEGY_DOCUMENT_SCHEMA_VERSION),
    };

    let outcome: SaveOutcome = { kind: 'written', document: updated };
    await this.writeHere((library) => {
      const saved = applySave(library, updated, read, generateStrategyId, Date.now());
      outcome = saved.outcome;
      return saved.library;
    });
    return outcome;
  }

  async rename(id: string, name: string): Promise<void> {
    const document = this.getById(id);
    if (!document) return;
    await this.save({ ...document, name }, document);
  }

  /**
   * Copie une stratégie sous un nouvel `id`. Le bloc est partagé par
   * référence : elles ne sont jamais mutées en place (voir strategy-tree.ops.ts),
   * donc éditer la copie ne touchera pas l'originale.
   *
   * La copie part **sans l'origine** d'une copie importée (`withoutOrigin`) : c'est un
   * document neuf de l'utilisateur, plus la copie d'une version publiée, et le compte
   * refuserait de le créer avec.
   */
  async duplicate(id: string, name?: string): Promise<StrategyDocument | null> {
    const source = this.getById(id);
    if (!source) return null;

    const now = Date.now();
    const copy: StrategyDocument = {
      ...withoutOrigin(source),
      id: generateStrategyId(),
      name: (name ?? `${source.name} (copy)`).trim(),
      createdAt: now,
      updatedAt: now,
    };

    await this.writeHere((library) => withLocalWrite(library, copy));
    return copy;
  }

  /**
   * Supprime ici. Un document déjà rangé sur le compte reste caché jusqu'à ce que le compte ait
   * pris la suppression — voir `withLocalRemoval`.
   *
   * `read` est le document que l'utilisateur a vu. Rend `false`, sans rien supprimer, si un autre
   * appareil l'a changé depuis (`applyRemoval`).
   */
  async remove(read: StrategyDocument): Promise<boolean> {
    let removed = false;
    await this.writeHere((library) => {
      const result = applyRemoval(library, read);
      removed = result.removed;
      return result.library;
    });
    return removed;
  }

  /**
   * Un geste d'ici sur la bibliothèque du wallet courant, ou **lève**.
   *
   * Sortir en silence faute de wallet laissait `save` rendre un document que
   * l'appelant annonçait comme enregistré, et qui n'existait nulle part. Dans
   * une app qui finit par confier ces règles à un bot, une écriture qui
   * n'arrive pas doit se voir tout de suite — au moment où l'utilisateur peut
   * encore réessayer, pas quand la stratégie a disparu.
   */
  private async writeHere(change: (library: WalletLibrary) => WalletLibrary): Promise<void> {
    const address = await this.requireAddress();
    let changed = false;
    await this.update(address, (library) => {
      const next = change(library);
      changed = next !== library;
      return next;
    });
    if (changed) this.localChanges$.next(address);
  }

  private async requireAddress(): Promise<string> {
    const address = await this.walletAddress();
    if (!address) {
      throw new Error('No wallet selected: the strategy library has nowhere to write.');
    }
    return address;
  }

  private async readAll(): Promise<StrategyLibraryStorage> {
    return (await this.storage.get<StrategyLibraryStorage>(this.STORAGE_KEY)) ?? {};
  }

  private enqueue<T>(task: () => Promise<T>): Promise<T> {
    const run = this.queue.then(task);
    // Un échec est rendu à son appelant ; il n'empêche pas la suite de la file.
    this.queue = run.catch(() => undefined);
    return run;
  }
}

let idSequence = 0;

/**
 * Identifiant stable d'une stratégie. `crypto.randomUUID` quand il est
 * disponible ; sinon horodatage + compteur, comme `generateHlineId`
 * (indicator-hline-defaults.util.ts). Les deux tiennent dans le motif du
 * compte (`STRATEGY_ID_PATTERN`, 80 caractères au plus de lettres, chiffres,
 * `_` et `-`). Le repli n'est unique que sur cet appareil : deux appareils
 * sans `randomUUID` pourraient se rencontrer, et le compte refuserait alors
 * la seconde création (`409`), qui serait gardée sous un autre `id`.
 */
export function generateStrategyId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `st_${crypto.randomUUID()}`;
  }

  idSequence += 1;
  return `st_${Date.now().toString(36)}_${idSequence}`;
}
