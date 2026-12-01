import { migrateStrategyDocument, type StrategyDocument } from '../models/strategy-document.model';

/**
 * ============================================================================
 * 🗂️ LA BIBLIOTHÈQUE D'UN WALLET, ET CE QUE LE COMPTE EN SAIT (étape 5c)
 *
 * Local d'abord (décidé le 2026-11-27) : on construit et on backteste sans
 * jeton, et le jeton ne vit qu'une heure. Chaque document garde donc, à côté de
 * son contenu, **la version du compte sur laquelle il repose** (`base`) et **ce
 * qui reste à envoyer** (`pending`) — exactement ce qu'il faut pour envoyer une
 * écriture avec `expectedVersion` et laisser le compte refuser une écriture
 * périmée.
 *
 * Fonctions pures : le service les applique à ce qu'il relit du stockage. Les
 * règles de la synchronisation elle-même sont dans `library-sync.util.ts`.
 * ============================================================================
 */

/**
 * Ce qui reste à envoyer au compte pour un document.
 *
 * - `none` : le contenu local est celui de la version `base` du compte ;
 * - `write` : le contenu local est à écrire, à la version attendue `base` (0 : une création) ;
 * - `delete` : supprimé ici, la suppression est à envoyer. Le document reste rangé, **caché** des
 *   écrans, jusqu'à ce que le compte l'ait prise : l'effacer tout de suite le ferait revenir à la
 *   synchronisation suivante, que le compte range toujours.
 */
export type PendingChange = 'none' | 'write' | 'delete';

export interface LibraryEntry {
  document: StrategyDocument;
  /** La version du compte sur laquelle repose `document` ; **0** : jamais rangé sur le compte. */
  base: number;
  pending: PendingChange;
}

/**
 * Le compte que cette bibliothèque a rejoint.
 *
 * Les `base` n'ont de sens que pour **ce** service de comptes : la même bibliothèque lue contre un
 * autre (passer l'app du service de développement à celui de production) les ferait comparer à des
 * versions sans rapport, et un compte vide ferait retirer ici tout ce qui avait été synchronisé.
 * D'où l'URL, comparée à chaque passage (`resetForAnotherService`).
 */
export interface LibraryAccountLink {
  serviceUrl: string;
  joinedAt: number;
  /** Le dernier passage qui a tout envoyé et tout relu ; `null` avant le premier. */
  lastSyncedAt: number | null;
}

/** Ce qu'une synchronisation a fait d'un document, pour pouvoir le relire après coup. */
export type SyncEventKind =
  /** La bibliothèque de cet appareil a rejoint le compte. */
  | 'joined'
  /** Un document du compte est arrivé ici. */
  | 'added-from-account'
  /** Le compte avait une version plus récente, qui a remplacé celle d'ici. */
  | 'updated-from-account'
  /** Supprimé sur un autre appareil : retiré ici. */
  | 'deleted-on-account'
  /** La version d'ici a perdu un conflit : elle est gardée sous un nouvel `id`. */
  | 'kept-as-copy'
  /** Supprimé ici, mais modifié ailleurs entre-temps : la suppression n'a pas été appliquée. */
  | 'deletion-not-applied'
  /** Absent du compte sans trace de suppression, retiré ici après confirmation. */
  | 'removed-not-on-account'
  /** Absent du compte sans trace de suppression, renvoyé au compte après confirmation. */
  | 'sent-back'
  /** L'URL du service de comptes a changé : la bibliothèque doit rejoindre le nouveau compte. */
  | 'service-changed';

export interface SyncEvent {
  at: number;
  kind: SyncEventKind;
  /** Le nom du document concerné, ou un résumé pour `joined` et `service-changed`. */
  name: string;
  /** Une précision : le nom de la copie, ce qui a changé ailleurs. */
  detail?: string;
}

/** Ce que le journal garde : assez pour comprendre les derniers passages, pas une archive. */
export const SYNC_JOURNAL_LIMIT = 50;

/** La bibliothèque d'un wallet, telle qu'elle est rangée. */
export interface WalletLibrary {
  format: typeof WALLET_LIBRARY_FORMAT;
  entries: LibraryEntry[];
  /** `null` tant que cet appareil n'a pas rejoint le compte : rien n'est envoyé avant. */
  account: LibraryAccountLink | null;
  /** Le plus récent en dernier. */
  journal: SyncEvent[];
  /**
   * Jusqu'où le journal a été lu, en millisecondes. Ce qui vient après reste signalé sur la ligne
   * d'état, quel que soit le nombre de passages entre-temps : un conflit réglé par une copie ne
   * doit pas s'effacer de l'écran au passage suivant sans avoir été vu.
   */
  journalReadAt: number;
}

/**
 * 2 depuis l'étape 5c (2026-12-01). Le format 1 était la liste nue des documents ; il se lit
 * toujours, chaque document devenant une écriture en attente sur un compte pas encore rejoint.
 */
export const WALLET_LIBRARY_FORMAT = 2;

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
    account: readAccountLink(raw['account']),
    journal: Array.isArray(raw['journal']) ? (raw['journal'] as SyncEvent[]) : [],
    journalReadAt: typeof raw['journalReadAt'] === 'number' ? raw['journalReadAt'] : 0,
  };
}

/** Les documents à montrer : tout sauf les suppressions pas encore prises par le compte. */
export function liveDocuments(library: WalletLibrary): StrategyDocument[] {
  return library.entries
    .filter((entry) => entry.pending !== 'delete')
    .map((entry) => entry.document);
}

/** Combien de changements faits ici le compte n'a pas encore pris. */
export function pendingCount(library: WalletLibrary): number {
  return library.entries.filter((entry) => entry.pending !== 'none').length;
}

/**
 * Écrit un document ici : il remplace celui du même `id`, ou s'ajoute à la fin, et devient une
 * écriture en attente à la même `base`.
 */
export function withLocalWrite(library: WalletLibrary, document: StrategyDocument): WalletLibrary {
  const index = library.entries.findIndex((entry) => entry.document.id === document.id);
  if (index === -1) {
    return {
      ...library,
      entries: [...library.entries, { document, base: 0, pending: 'write' }],
    };
  }
  return {
    ...library,
    entries: library.entries.map((entry, i) =>
      i === index ? { document, base: entry.base, pending: 'write' as const } : entry,
    ),
  };
}

/**
 * Supprime un document ici. Jamais rangé sur le compte (`base` 0) : il disparaît, il n'y a rien à
 * lui dire. Sinon il devient une suppression en attente, cachée des écrans — voir `PendingChange`.
 */
export function withLocalRemoval(library: WalletLibrary, id: string): WalletLibrary {
  const entry = library.entries.find((candidate) => candidate.document.id === id);
  if (!entry) return library;
  if (entry.base === 0) {
    return {
      ...library,
      entries: library.entries.filter((candidate) => candidate !== entry),
    };
  }
  return {
    ...library,
    entries: library.entries.map((candidate) =>
      candidate === entry ? { ...candidate, pending: 'delete' as const } : candidate,
    ),
  };
}

/** Les événements du journal venus depuis sa dernière lecture. */
export function unreadJournal(library: WalletLibrary): number {
  return library.journal.filter((event) => event.at > library.journalReadAt).length;
}

/** Le journal a été ouvert : ce qu'il contient a été vu. */
export function withJournalRead(library: WalletLibrary, now: number): WalletLibrary {
  return unreadJournal(library) === 0 ? library : { ...library, journalReadAt: now };
}

/** Ajoute des événements au journal, en ne gardant que les `SYNC_JOURNAL_LIMIT` derniers. */
export function withJournal(library: WalletLibrary, events: readonly SyncEvent[]): WalletLibrary {
  if (events.length === 0) return library;
  return { ...library, journal: [...library.journal, ...events].slice(-SYNC_JOURNAL_LIMIT) };
}

function readEntry(raw: unknown, index: number): LibraryEntry {
  const entry = isRecord(raw) ? raw : {};
  const document = readDocument(entry['document'], index);
  const base = entry['base'];
  const pending = entry['pending'];
  if (
    typeof base !== 'number' ||
    !Number.isSafeInteger(base) ||
    base < 0 ||
    (pending !== 'none' && pending !== 'write' && pending !== 'delete') ||
    (base === 0 && pending !== 'write')
  ) {
    throw new Error(
      `Strategy library entry ${index + 1} ("${document.name}") carries an unreadable sync state: ` +
        'the library was left untouched.',
    );
  }
  return { document, base, pending };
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

/**
 * Un lien illisible fait lever, comme une entrée : le lire comme `null` ferait redemander la
 * jonction sans dire pourquoi, sur des `base` qui ne se rapporteraient plus à rien.
 */
function readAccountLink(raw: unknown): LibraryAccountLink | null {
  if (raw === null || raw === undefined) return null;
  const link = isRecord(raw) ? raw : {};
  const { serviceUrl, joinedAt, lastSyncedAt } = link;
  if (typeof serviceUrl !== 'string' || typeof joinedAt !== 'number') {
    throw new Error(
      'The strategy library names its account in a form this build cannot read: the library was left untouched.',
    );
  }
  return {
    serviceUrl,
    joinedAt,
    lastSyncedAt: typeof lastSyncedAt === 'number' ? lastSyncedAt : null,
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
