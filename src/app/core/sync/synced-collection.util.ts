/**
 * ============================================================================
 * 🗂️ UNE COLLECTION SYNCHRONISÉE AVEC LE COMPTE : CE QUE L'APPAREIL EN GARDE
 *
 * Local d'abord (décidé le 2026-11-27 pour les stratégies, repris le
 * 2026-12-15 pour les charts) : on modifie sans session, et une session ne vit
 * qu'une heure. Chaque document garde donc, à côté de son contenu, **la version
 * du compte sur laquelle il repose** (`base`) et **ce qui reste à envoyer**
 * (`pending`) — exactement ce qu'il faut pour envoyer une écriture avec
 * `expectedVersion` et laisser le compte refuser une écriture périmée.
 *
 * Extrait de la bibliothèque de stratégies le 2026-12-15, pour que les charts
 * de la watchlist s'y branchent sans recopier ces règles (étape 2 de
 * `docs/watchlist/account-sync.md`). Rien ici ne connaît une stratégie ni un
 * chart : l'identité d'un document et la forme d'une entrée sont données par
 * la collection (`CollectionShape`).
 *
 * Fonctions pures. Les règles d'un passage sont dans `sync-pass.util.ts`, son
 * enchaînement dans `collection-sync.ts`.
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

/** Un document de la collection et ce que le compte en sait. Une collection peut y ajouter des champs. */
export interface SyncedEntry<D> {
  document: D;
  /** La version du compte sur laquelle repose `document` ; **0** : jamais rangé sur le compte. */
  base: number;
  pending: PendingChange;
}

/**
 * Le compte que cette collection a rejoint.
 *
 * Les `base` n'ont de sens que pour **ce** service de comptes : la même collection lue contre un
 * autre (passer l'app du service de développement à celui de production) les ferait comparer à des
 * versions sans rapport, et un compte vide ferait retirer ici tout ce qui avait été synchronisé.
 * D'où l'URL, comparée à chaque passage (`resetForAnotherService`).
 */
export interface AccountLink {
  serviceUrl: string;
  joinedAt: number;
  /** Le dernier passage qui a tout envoyé et tout relu ; `null` avant le premier. */
  lastSyncedAt: number | null;
  /**
   * L'ETag de la dernière liste du compte appliquée ici, quand le compte en donne un (étape 5c) :
   * la lecture suivante le renvoie, et le compte répond `304` si rien n'a bougé.
   *
   * Il ne vaut que pour l'état que cette liste a produit : rangé dans la même écriture, et oublié
   * avec le lien — autre service, jonction. Une lecture qui laisse une question ouverte (des
   * documents que le compte n'a plus) ne le garde pas : après un `304`, elle ne se reposerait pas.
   * Absent, la lecture rend la liste entière ; le perdre ne coûte que cela, d'où un champ que les
   * formats rangés n'ont pas eu à compter.
   */
  listEtag?: string;
}

/** Ce qu'une synchronisation a fait d'un document, pour pouvoir le relire après coup. */
export type SyncEventKind =
  /** La collection de cet appareil a rejoint le compte. */
  | 'joined'
  /** Un document du compte est arrivé ici. */
  | 'added-from-account'
  /** Le compte avait une version plus récente, qui a remplacé celle d'ici. */
  | 'updated-from-account'
  /** Supprimé sur un autre appareil : retiré ici. */
  | 'deleted-on-account'
  /** La version d'ici a perdu un conflit : elle est gardée sous un nouvel `id` (une stratégie). */
  | 'kept-as-copy'
  /** Supprimé ici, mais modifié ailleurs entre-temps : la suppression n'a pas été appliquée. */
  | 'deletion-not-applied'
  /**
   * Modifié ici et ailleurs, sur des éléments différents : les deux versions ont été fusionnées (un
   * chart, qui n'a pas de copie possible). `detail` dit ce qui a été gardé malgré un retrait.
   */
  | 'merged'
  /**
   * Modifié ici et ailleurs, et le même champ des deux côtés, différemment : le chart attend le
   * choix de l'utilisateur, et n'est pas envoyé d'ici là. `detail` nomme chaque conflit.
   */
  | 'conflict'
  /** L'utilisateur a tranché un conflit : `detail` dit quel côté il a gardé. */
  | 'conflict-resolved'
  /** Supprimé ailleurs, mais modifié ici entre-temps : gardé, et renvoyé au compte (un chart). */
  | 'kept-after-deletion'
  /** Absent du compte sans trace de suppression, retiré ici après confirmation. */
  | 'removed-not-on-account'
  /** Absent du compte sans trace de suppression, renvoyé au compte après confirmation. */
  | 'sent-back'
  /** L'URL du service de comptes a changé : la collection doit rejoindre le nouveau compte. */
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

/** Une collection d'un wallet, telle qu'elle est rangée. Chaque collection y ajoute son `format`. */
export interface SyncedCollection<E extends SyncedEntry<unknown>> {
  entries: E[];
  /** `null` tant que cet appareil n'a pas rejoint le compte : rien n'est envoyé avant. */
  account: AccountLink | null;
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
 * Ce qu'une collection dit d'elle-même pour que ces règles s'appliquent à ses documents : leur
 * identité, et la forme de ses entrées.
 */
export interface CollectionShape<D, E extends SyncedEntry<D>> {
  /** L'identité d'un document : l'`id` d'une stratégie, la paire d'un chart. */
  idOf(document: D): string;
  /**
   * L'entrée d'un document qui repose sur la version `base` du compte, dont le contenu est
   * `baseContent` (`null` à `base` 0). Ce qu'une collection garde à côté du document s'y construit
   * — un chart garde ce contenu, dont sa fusion a besoin ; une stratégie n'en garde rien.
   */
  entry(document: D, base: number, pending: PendingChange, baseContent: D | null): E;
}

/** Les entrées à montrer : tout sauf les suppressions pas encore prises par le compte. */
export function liveEntries<E extends SyncedEntry<unknown>>(collection: SyncedCollection<E>): E[] {
  return collection.entries.filter((entry) => entry.pending !== 'delete');
}

/** Combien de changements faits ici le compte n'a pas encore pris. */
export function pendingCount(collection: SyncedCollection<SyncedEntry<unknown>>): number {
  return collection.entries.filter((entry) => entry.pending !== 'none').length;
}

/**
 * Écrit un document ici : il remplace celui de la même identité, ou s'ajoute à la fin, et devient
 * une écriture en attente sur la même `base` — ce que l'entrée garde d'autre aussi. Une suppression
 * en attente revit ainsi.
 */
export function withLocalWrite<D, E extends SyncedEntry<D>, C extends SyncedCollection<E>>(
  collection: C,
  document: D,
  shape: CollectionShape<D, E>,
): C {
  const id = shape.idOf(document);
  const index = collection.entries.findIndex((entry) => shape.idOf(entry.document) === id);
  if (index === -1) {
    return {
      ...collection,
      entries: [...collection.entries, shape.entry(document, 0, 'write', null)],
    };
  }
  return {
    ...collection,
    entries: collection.entries.map((entry, i) =>
      i === index ? { ...entry, document, pending: 'write' as const } : entry,
    ),
  };
}

/**
 * Supprime un document ici. Jamais rangé sur le compte (`base` 0) : il disparaît, il n'y a rien à
 * lui dire. Sinon il devient une suppression en attente, cachée des écrans — voir `PendingChange`.
 * Déjà une suppression en attente : rien ne change, et rien n'est réécrit.
 */
export function withLocalRemoval<D, E extends SyncedEntry<D>, C extends SyncedCollection<E>>(
  collection: C,
  id: string,
  shape: Pick<CollectionShape<D, E>, 'idOf'>,
): C {
  const entry = collection.entries.find((candidate) => shape.idOf(candidate.document) === id);
  if (!entry || entry.pending === 'delete') return collection;
  if (entry.base === 0) {
    return {
      ...collection,
      entries: collection.entries.filter((candidate) => candidate !== entry),
    };
  }
  return {
    ...collection,
    entries: collection.entries.map((candidate) =>
      candidate === entry ? { ...candidate, pending: 'delete' as const } : candidate,
    ),
  };
}

/** Les événements du journal venus depuis sa dernière lecture. */
export function unreadJournal(collection: SyncedCollection<SyncedEntry<unknown>>): number {
  return collection.journal.filter((event) => event.at > collection.journalReadAt).length;
}

/** Le journal a été ouvert : ce qu'il contient a été vu. */
export function withJournalRead<C extends SyncedCollection<SyncedEntry<unknown>>>(
  collection: C,
  now: number,
): C {
  return unreadJournal(collection) === 0 ? collection : { ...collection, journalReadAt: now };
}

/** Ajoute des événements au journal, en ne gardant que les `SYNC_JOURNAL_LIMIT` derniers. */
export function withJournal<C extends SyncedCollection<SyncedEntry<unknown>>>(
  collection: C,
  events: readonly SyncEvent[],
): C {
  if (events.length === 0) return collection;
  return {
    ...collection,
    journal: [...collection.journal, ...events].slice(-SYNC_JOURNAL_LIMIT),
  };
}

/**
 * La liste du compte que cet état reflète désormais, par son ETag ; `null` : aucune dont on puisse
 * se prévaloir. Sans compte rejoint, rien ne change.
 */
export function withListEtag<C extends SyncedCollection<SyncedEntry<unknown>>>(
  collection: C,
  etag: string | null,
): C {
  const account = collection.account;
  if (account === null || (account.listEtag ?? null) === etag) return collection;
  const { listEtag: _previous, ...link } = account;
  return { ...collection, account: etag === null ? link : { ...link, listEtag: etag } };
}

/** Un passage a tout relu et tout envoyé. */
export function withSyncedAt<C extends SyncedCollection<SyncedEntry<unknown>>>(
  collection: C,
  now: number,
): C {
  return collection.account
    ? { ...collection, account: { ...collection.account, lastSyncedAt: now } }
    : collection;
}

// ── Relire ce qui est rangé ──────────────────────────────────────────────────

/**
 * L'état de synchronisation d'une entrée rangée, ou `null` s'il est illisible — à l'appelant de
 * lever en nommant le document. Une entrée jamais rangée sur le compte (`base` 0) ne peut être
 * qu'une écriture en attente.
 */
export function readSyncState(
  entry: Record<string, unknown>,
): Pick<SyncedEntry<unknown>, 'base' | 'pending'> | null {
  const { base, pending } = entry;
  if (
    typeof base !== 'number' ||
    !Number.isSafeInteger(base) ||
    base < 0 ||
    (pending !== 'none' && pending !== 'write' && pending !== 'delete') ||
    (base === 0 && pending !== 'write')
  ) {
    return null;
  }
  return { base, pending };
}

/**
 * Ce qu'une collection rangée sait du compte : le lien et le journal.
 *
 * Un lien illisible fait lever (`unreadableLink`), comme une entrée : le lire comme `null` ferait
 * redemander la jonction sans dire pourquoi, sur des `base` qui ne se rapporteraient plus à rien.
 */
export function readAccountState(
  raw: Record<string, unknown>,
  unreadableLink: () => Error,
): Pick<SyncedCollection<SyncedEntry<unknown>>, 'account' | 'journal' | 'journalReadAt'> {
  return {
    account: readAccountLink(raw['account'], unreadableLink),
    journal: Array.isArray(raw['journal']) ? (raw['journal'] as SyncEvent[]) : [],
    journalReadAt: typeof raw['journalReadAt'] === 'number' ? raw['journalReadAt'] : 0,
  };
}

function readAccountLink(raw: unknown, unreadable: () => Error): AccountLink | null {
  if (raw === null || raw === undefined) return null;
  const link =
    typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  const { serviceUrl, joinedAt, lastSyncedAt, listEtag } = link;
  if (typeof serviceUrl !== 'string' || typeof joinedAt !== 'number') throw unreadable();
  return {
    serviceUrl,
    joinedAt,
    lastSyncedAt: typeof lastSyncedAt === 'number' ? lastSyncedAt : null,
    // Illisible, il est oublié : la lecture suivante rend la liste entière, rien de plus.
    ...(typeof listEtag === 'string' && listEtag !== '' ? { listEtag } : {}),
  };
}
