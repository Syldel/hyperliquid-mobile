import {
  liveEntries,
  readAccountState,
  readSyncState,
  withLocalRemoval as removeFromCollection,
  withLocalWrite as writeToCollection,
  type AccountLink,
  type CollectionShape,
  type SyncedCollection,
  type SyncedEntry,
} from '@sync/synced-collection.util';
import { migrateStrategyDocument, type StrategyDocument } from '../models/strategy-document.model';

/**
 * ============================================================================
 * 🗂️ LA BIBLIOTHÈQUE D'UN WALLET, ET CE QUE LE COMPTE EN SAIT (étape 5c)
 *
 * Local d'abord (décidé le 2026-11-27) : on construit et on backteste sans
 * jeton, et le jeton ne vit qu'une heure. Chaque document garde donc, à côté de
 * son contenu, **la version du compte sur laquelle il repose** (`base`) et **ce
 * qui reste à envoyer** (`pending`).
 *
 * Ce mécanisme est commun aux collections synchronisées depuis le 2026-12-15
 * (`core/sync/synced-collection.util.ts`) : ce fichier n'en garde que ce qui
 * est propre aux stratégies — le format rangé, la lecture des documents, et
 * l'identité d'une stratégie, son `id`. Les noms d'avant restent exportés d'ici,
 * pour que rien de ce qui les lit n'ait à changer.
 *
 * Fonctions pures : le service les applique à ce qu'il relit du stockage. Les
 * règles de la synchronisation elle-même sont dans `library-sync.util.ts`.
 * ============================================================================
 */

export {
  pendingCount,
  SYNC_JOURNAL_LIMIT,
  unreadJournal,
  withJournal,
  withJournalRead,
  type PendingChange,
  type SyncEvent,
  type SyncEventKind,
} from '@sync/synced-collection.util';

export type LibraryEntry = SyncedEntry<StrategyDocument>;

/** Le compte que cette bibliothèque a rejoint : voir `AccountLink`. */
export type LibraryAccountLink = AccountLink;

/** La bibliothèque d'un wallet, telle qu'elle est rangée. */
export interface WalletLibrary extends SyncedCollection<LibraryEntry> {
  format: typeof WALLET_LIBRARY_FORMAT;
}

/**
 * 2 depuis l'étape 5c (2026-12-01). Le format 1 était la liste nue des documents ; il se lit
 * toujours, chaque document devenant une écriture en attente sur un compte pas encore rejoint.
 */
export const WALLET_LIBRARY_FORMAT = 2;

/** Une stratégie s'identifie par son `id`, et son entrée ne garde rien d'autre que sa `base`. */
export const LIBRARY_SHAPE: CollectionShape<StrategyDocument, LibraryEntry> = {
  idOf: (document) => document.id,
  entry: (document, base, pending) => ({ document, base, pending }),
};

export function emptyWalletLibrary(): WalletLibrary {
  return {
    format: WALLET_LIBRARY_FORMAT,
    entries: [],
    account: null,
    journal: [],
    journalReadAt: 0,
  };
}

/**
 * La bibliothèque rangée pour un wallet, dans la forme courante.
 *
 * - **absente** : une bibliothèque vide ;
 * - **une liste** (le format 1, avant 5c) : chaque document devient une écriture en attente
 *   (`base` 0), sur un compte pas encore rejoint. Rien n'est écrit pendant la lecture : la forme 2
 *   n'atteint le stockage qu'à la prochaine écriture ;
 * - **le format 2** : relu tel quel, chaque document par `migrateStrategyDocument`.
 *
 * Une entrée illisible fait **lever**, sans rien réécrire : l'écarter, c'était l'effacer du stockage
 * à la prochaine écriture, sans que personne l'ait vue.
 */
export function readWalletLibrary(raw: unknown): WalletLibrary {
  if (raw === undefined || raw === null) return emptyWalletLibrary();

  if (Array.isArray(raw)) {
    return {
      ...emptyWalletLibrary(),
      entries: raw.map((stored, index) => ({
        document: readDocument(stored, index),
        base: 0,
        pending: 'write' as const,
      })),
    };
  }

  if (!isRecord(raw) || raw['format'] !== WALLET_LIBRARY_FORMAT || !Array.isArray(raw['entries'])) {
    throw new Error(
      'The strategy library is stored in a format this build cannot read: the library was left untouched.',
    );
  }

  const entries = raw['entries'].map((stored, index) => readEntry(stored, index));
  return {
    format: WALLET_LIBRARY_FORMAT,
    entries,
    ...readAccountState(
      raw,
      () =>
        new Error(
          'The strategy library names its account in a form this build cannot read: the library was left untouched.',
        ),
    ),
  };
}

/** Les documents à montrer : tout sauf les suppressions pas encore prises par le compte. */
export function liveDocuments(library: WalletLibrary): StrategyDocument[] {
  return liveEntries(library).map((entry) => entry.document);
}

/**
 * Écrit un document ici : il remplace celui du même `id`, ou s'ajoute à la fin, et devient une
 * écriture en attente à la même `base`.
 */
export function withLocalWrite(library: WalletLibrary, document: StrategyDocument): WalletLibrary {
  return writeToCollection(library, document, LIBRARY_SHAPE);
}

/**
 * Supprime un document ici. Jamais rangé sur le compte (`base` 0) : il disparaît, il n'y a rien à
 * lui dire. Sinon il devient une suppression en attente, cachée des écrans — voir `PendingChange`.
 */
export function withLocalRemoval(library: WalletLibrary, id: string): WalletLibrary {
  return removeFromCollection(library, id, LIBRARY_SHAPE);
}

function readEntry(raw: unknown, index: number): LibraryEntry {
  const entry = isRecord(raw) ? raw : {};
  const document = readDocument(entry['document'], index);
  const state = readSyncState(entry);
  if (state === null) {
    throw new Error(
      `Strategy library entry ${index + 1} ("${document.name}") carries an unreadable sync state: ` +
        'the library was left untouched.',
    );
  }
  return { document, ...state };
}

function readDocument(raw: unknown, index: number): StrategyDocument {
  const document = migrateStrategyDocument(raw);
  if (document) return document;

  const name = (raw as { name?: unknown } | null)?.name;
  throw new Error(
    `Strategy library entry ${index + 1}${typeof name === 'string' ? ` ("${name}")` : ''} ` +
      'has neither a block nor rules: the library was left untouched.',
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
