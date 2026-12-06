import { HttpErrorResponse } from '@angular/common/http';
import {
  MAX_STRATEGY_NAME_LENGTH,
  type StrategyLibraryErrorBody,
  type StrategyLibraryRecord,
} from '@syldel/trading-shared-types';
import { withoutOrigin, type StrategyDocument } from '../models/strategy-document.model';
import {
  withJournal,
  withLocalRemoval,
  withLocalWrite,
  type LibraryEntry,
  type SyncEvent,
  type WalletLibrary,
} from './library-state.util';

/**
 * ============================================================================
 * 🔄 LA SYNCHRONISATION DE LA BIBLIOTHÈQUE AVEC LE COMPTE (étape 5c)
 *
 * Le compte (`nest-mongo-user`, module `strategies`) fait autorité quand on a
 * un jeton ; cet appareil, sinon. Une écriture porte la version sur laquelle
 * elle repose, et le compte refuse une écriture périmée (`409 STALE_VERSION`)
 * en rendant ce qu'il range. Le contrat : `strategy-library.ts` dans
 * `@syldel/trading-shared-types`.
 *
 * **Un conflit se règle comme Joplin le fait** (décidé le 2026-12-01) : la
 * version du compte garde l'`id` — et donc les références de la watchlist —,
 * la version d'ici est gardée sous un nouvel `id`, nommée « (conflict …) », et
 * le journal le dit. Lu en brut dans la documentation de Joplin
 * (`readme/apps/conflict.md`) : il copie la note locale dans un carnet
 * « Conflicts », puis la note distante la remplace. Rien ne bloque, rien n'est
 * écrasé, rien n'est perdu ; la bibliothèque n'exécute rien (une paire garde sa
 * propre copie), un choix à chaque conflit n'aurait donc rien protégé de plus.
 *
 * Fonctions pures : `StrategyLibrarySyncService` appelle le compte et les
 * applique à la bibliothèque relue du stockage.
 *
 * Le mécanisme servira aussi aux watchlists (décidé le 2026-11-23) ; ces
 * fonctions sont écrites pour les stratégies, et se généraliseront ce jour-là.
 * ============================================================================
 */

/**
 * Le document que le compte range, sans ce que le serveur écrit pour lui-même (`version`,
 * `storedAt`, `deletedAt`). L'origine d'une copie (`forkedFrom`) **en fait partie** : le compte seul
 * l'écrit, mais elle appartient au document, et l'app la porte (`StrategyDocument.forkedFrom`).
 * Avant 5e2a, elle était laissée ici — une copie rangée sur l'appareil par un build antérieur ne
 * l'a donc pas, et la reprend au compte (`withAccountOrigin`).
 */
export function documentOfRecord(record: StrategyLibraryRecord): StrategyDocument {
  return {
    id: record.id,
    name: record.name,
    ...(record.description !== undefined ? { description: record.description } : {}),
    block: record.block,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
    schemaVersion: record.schemaVersion,
    ...(record.forkedFrom !== undefined ? { forkedFrom: record.forkedFrom } : {}),
  };
}

/**
 * Le document d'ici avec l'origine que le compte range pour lui, à la version sur laquelle il
 * repose. Le compte seul écrit l'origine : à la même version, la sienne fait foi, et une copie lue
 * par un build antérieur à 5e2a — qui la laissait de côté — la retrouve ainsi sans rien envoyer.
 * Rendu tel quel quand elles sont déjà égales.
 */
function withAccountOrigin(
  document: StrategyDocument,
  record: StrategyLibraryRecord,
): StrategyDocument {
  if (canonicalJson(document.forkedFrom ?? null) === canonicalJson(record.forkedFrom ?? null)) {
    return document;
  }
  const bare = withoutOrigin(document);
  return record.forkedFrom === undefined ? bare : { ...bare, forkedFrom: record.forkedFrom };
}

/**
 * Ce que le journal dit quand une copie dérivée part sans l'origine du document dont elle vient :
 * la perdre est la règle, la taire ne l'est pas.
 */
export const ORIGIN_DROPPED = 'without its marketplace origin';

/**
 * Même stratégie, à la lecture : nom, description et bloc. Les dates n'y sont pas — la même
 * stratégie réécrite à une autre heure reste la même — et l'ordre des clés du bloc non plus.
 */
export function sameContent(
  a: Pick<StrategyDocument, 'name' | 'description' | 'block'>,
  b: Pick<StrategyDocument, 'name' | 'description' | 'block'>,
): boolean {
  return (
    a.name === b.name &&
    (a.description ?? '') === (b.description ?? '') &&
    canonicalJson(a.block) === canonicalJson(b.block)
  );
}

/** Le même document, dates comprises : ce qui a été envoyé est-il encore ce qui est rangé ici ? */
export function sameDocument(a: StrategyDocument, b: StrategyDocument): boolean {
  return canonicalJson(a) === canonicalJson(b);
}

/**
 * Où en est la synchronisation du wallet courant, pendant cette session.
 *
 * Sans jeton, rien ne part et l'écran le dit à partir de la bibliothèque elle-même (ce qui attend,
 * le compte rejoint ou non) : cet état ne décrit que les passages faits avec un jeton.
 */
export type LibrarySyncPhase =
  /** Aucun passage encore. */
  | { kind: 'idle' }
  | { kind: 'syncing' }
  /** Le dernier passage a relu le compte et envoyé ce qu'il pouvait. */
  | { kind: 'synced'; at: number }
  /** Cet appareil n'a pas encore rejoint le compte, et la jonction enverrait quelque chose. */
  | { kind: 'join-needed'; plan: JoinPlan }
  /** Le compte a refusé le jeton (`401`) : il faut se reconnecter. */
  | { kind: 'signed-out' }
  /** Le passage s'est arrêté : réseau, service, stockage. Ce qui attend attend toujours. */
  | { kind: 'failed'; message: string };

// ── Les réponses du compte ──────────────────────────────────────────────────

/** Ce qu'un refus du compte veut dire pour la synchronisation. */
export type LibraryFailure =
  /** `409 STALE_VERSION` : le compte range autre chose, rendu dans `current`. */
  | { kind: 'conflict'; current: StrategyLibraryRecord | null }
  /** `400` : le document ne passe pas le contrôle du contrat. Il reste ici, en attente. */
  | { kind: 'rejected'; message: string }
  /** `409 STRATEGY_LIBRARY_FULL` : le compte n'en prend pas de nouveau. */
  | { kind: 'full'; message: string }
  /** `401` : plus de jeton valide. Tout reste en attente jusqu'à la prochaine connexion. */
  | { kind: 'unauthorized' }
  /** Le reste : réseau, `500`, réponse inattendue. Le passage s'arrête, rien n'est perdu. */
  | { kind: 'failed'; message: string };

export function libraryFailureOf(error: unknown): LibraryFailure {
  if (!(error instanceof HttpErrorResponse)) {
    return { kind: 'failed', message: error instanceof Error ? error.message : String(error) };
  }

  const body = (error.error ?? null) as Partial<StrategyLibraryErrorBody> | null;
  if (error.status === 401) return { kind: 'unauthorized' };
  if (error.status === 409 && body?.code === 'STALE_VERSION') {
    return { kind: 'conflict', current: body.current ?? null };
  }
  if (error.status === 409 && body?.code === 'STRATEGY_LIBRARY_FULL') {
    return { kind: 'full', message: body.message ?? 'The account library is full.' };
  }
  if (error.status === 400 && body?.code === 'INVALID_STRATEGY_DOCUMENT') {
    return { kind: 'rejected', message: body.message ?? 'The account refused the document.' };
  }
  if (error.status === 0) {
    return { kind: 'failed', message: 'The user service could not be reached.' };
  }
  const detail = typeof body?.message === 'string' ? `: ${body.message}` : '.';
  return { kind: 'failed', message: `The user service answered ${error.status}${detail}` };
}

// ── La jonction : la première fois que cet appareil rejoint le compte ────────

/**
 * Ce que deviendrait un document d'ici en rejoignant le compte — la sémantique de l'import
 * (`planImport`) : jamais d'écrasement, jamais d'abandon silencieux.
 */
export type JoinOutcome =
  /** Son `id` est libre sur le compte : il y sera écrit. */
  | 'added'
  /** Le compte range la même stratégie sous le même `id` : rien à envoyer. */
  | 'already-present'
  /** Le compte en range la trace, au même contenu : supprimée ailleurs, retirée ici. */
  | 'deleted-on-account'
  /** Le compte range autre chose sous cet `id` : la version d'ici est gardée sous un nouvel `id`. */
  | 'kept-as-copy';

export interface JoinPlan {
  local: { name: string; outcome: JoinOutcome }[];
  /** Les noms des documents du compte qui arriveraient ici. */
  fromAccount: string[];
}

export function planJoin(
  library: WalletLibrary,
  records: readonly StrategyLibraryRecord[],
): JoinPlan {
  const byId = new Map(records.map((record) => [record.id, record]));
  const joinable = joinableEntries(library);
  const local = joinable.map((entry) => ({
    name: entry.document.name,
    outcome: joinOutcomeOf(entry, byId.get(entry.document.id)),
  }));
  const localIds = new Set(joinable.map((entry) => entry.document.id));
  const fromAccount = records
    .filter((record) => record.deletedAt === null && !localIds.has(record.id))
    .map((record) => record.name);
  return { local, fromAccount };
}

/** Une jonction qui n'envoie rien n'a rien à faire confirmer : elle ne fait qu'apporter le compte ici. */
export function joinSendsNothing(plan: JoinPlan): boolean {
  return plan.local.every(
    ({ outcome }) => outcome === 'already-present' || outcome === 'deleted-on-account',
  );
}

/**
 * Applique la jonction, telle que `planJoin` l'a annoncée sur les mêmes documents. Les écritures
 * restent **en attente** : c'est le passage qui suit qui les envoie.
 */
export function applyJoin(
  library: WalletLibrary,
  records: readonly StrategyLibraryRecord[],
  serviceUrl: string,
  newId: () => string,
  now: number,
): WalletLibrary {
  const byId = new Map(records.map((record) => [record.id, record]));
  const entries: LibraryEntry[] = [];
  const events: SyncEvent[] = [];
  const counts: Record<JoinOutcome, number> = {
    added: 0,
    'already-present': 0,
    'deleted-on-account': 0,
    'kept-as-copy': 0,
  };

  let originsDropped = 0;

  const joinable = joinableEntries(library);
  for (const entry of joinable) {
    const record = byId.get(entry.document.id);
    const outcome = joinOutcomeOf(entry, record);
    counts[outcome] += 1;

    if (outcome === 'added' || record === undefined) {
      // Une création : le compte refuse qu'elle porte une origine. Une copie importée ne peut
      // arriver ici que d'un autre service de comptes, dont la fiche ne veut rien dire pour celui-ci.
      if (entry.document.forkedFrom !== undefined) originsDropped += 1;
      entries.push({ document: withoutOrigin(entry.document), base: 0, pending: 'write' });
      continue;
    }
    const settled = yieldToAccount(entry, record, newId, now);
    entries.push(...settled.entries);
    events.push(...settled.events);
  }

  const localIds = new Set(joinable.map((entry) => entry.document.id));
  for (const record of records) {
    if (record.deletedAt !== null || localIds.has(record.id)) continue;
    entries.push({ document: documentOfRecord(record), base: record.version, pending: 'none' });
    events.push({ at: now, kind: 'added-from-account', name: record.name });
  }

  const summary = [
    `${counts.added} to send`,
    ...(originsDropped > 0 ? [`${originsDropped} of them without their marketplace origin`] : []),
    `${counts['already-present']} already there`,
    ...(counts['deleted-on-account'] > 0
      ? [`${counts['deleted-on-account']} deleted on the account`]
      : []),
    ...(counts['kept-as-copy'] > 0 ? [`${counts['kept-as-copy']} kept as a copy`] : []),
  ].join(', ');

  return withJournal(
    {
      ...library,
      entries,
      account: { serviceUrl, joinedAt: now, lastSyncedAt: null },
    },
    [{ at: now, kind: 'joined', name: serviceUrl, detail: summary }, ...events],
  );
}

// ── Un passage : relire le compte, puis envoyer ce qui attend ───────────────

export interface PullResult {
  library: WalletLibrary;
  /**
   * Les documents synchronisés autrefois que le compte n'a plus, **sans trace** de suppression. Le
   * contrat dit qu'il faut alors les retirer ici, le compte faisant autorité — mais un compte vide
   * ou remplacé y ressemble trait pour trait. Ils ne sont donc retirés qu'après confirmation
   * (`resolveMissing`), et restent intacts en attendant.
   */
  missing: StrategyDocument[];
}

/**
 * Ce que la liste du compte (`GET /strategies`) change ici, pour les documents **sans** écriture
 * en attente — ceux qui en ont une sont jugés par le compte quand elle part.
 */
export function applyPull(
  library: WalletLibrary,
  records: readonly StrategyLibraryRecord[],
  newId: () => string,
  now: number,
): PullResult {
  const byId = new Map(records.map((record) => [record.id, record]));
  const entries: LibraryEntry[] = [];
  const events: SyncEvent[] = [];
  const missing: StrategyDocument[] = [];

  for (const entry of library.entries) {
    const record = byId.get(entry.document.id);

    if (entry.pending !== 'none') {
      entries.push(entry);
      continue;
    }
    if (record === undefined) {
      missing.push(entry.document);
      entries.push(entry);
      continue;
    }
    if (record.deletedAt !== null) {
      events.push({ at: now, kind: 'deleted-on-account', name: entry.document.name });
      continue;
    }
    if (record.version === entry.base) {
      const document = withAccountOrigin(entry.document, record);
      entries.push(document === entry.document ? entry : { ...entry, document });
      continue;
    }
    if (record.version > entry.base) {
      const document = documentOfRecord(record);
      if (!sameContent(entry.document, document)) {
        events.push({
          at: now,
          kind: 'updated-from-account',
          name: document.name,
          ...(document.name !== entry.document.name
            ? { detail: `was “${entry.document.name}”` }
            : {}),
        });
      }
      entries.push({ document, base: record.version, pending: 'none' });
      continue;
    }
    // Le compte range une version **plus ancienne** que celle sur laquelle repose ce document : il
    // a été restauré, ou ce n'est plus le même. Il fait autorité, et la version d'ici est gardée.
    const settled = yieldToAccount(entry, record, newId, now);
    entries.push(...settled.entries);
    events.push(...settled.events);
  }

  const localIds = new Set(library.entries.map((entry) => entry.document.id));
  for (const record of records) {
    if (record.deletedAt !== null || localIds.has(record.id)) continue;
    entries.push({ document: documentOfRecord(record), base: record.version, pending: 'none' });
    events.push({ at: now, kind: 'added-from-account', name: record.name });
  }

  return { library: withJournal({ ...library, entries }, events), missing };
}

/**
 * Le compte a pris une écriture. Le document repose désormais sur sa version ; il ne redevient
 * « à jour » que s'il n'a pas changé ici pendant l'envoi.
 */
export function applyWritten(
  library: WalletLibrary,
  sent: StrategyDocument,
  record: StrategyLibraryRecord,
): WalletLibrary {
  const index = library.entries.findIndex((entry) => entry.document.id === sent.id);
  if (index === -1) {
    // Supprimé ici pendant l'envoi d'une création : le compte le range maintenant, et le
    // retirer seulement d'ici le ferait revenir au passage suivant. La suppression part à son tour.
    return {
      ...library,
      entries: [...library.entries, { document: sent, base: record.version, pending: 'delete' }],
    };
  }

  const entry = library.entries[index];
  const pending =
    entry.pending === 'delete' ? 'delete' : sameDocument(entry.document, sent) ? 'none' : 'write';
  // Un remplacement qui omet l'origine — envoyé par un document lu avant 5e2a — la laisse au
  // compte, qui la rend : le document d'ici la reprend, sans redevenir une écriture en attente.
  return replaceAt(library, index, [
    { document: withAccountOrigin(entry.document, record), base: record.version, pending },
  ]);
}

/** Le compte a pris une suppression : elle n'a plus rien à attendre ici. */
export function applyDeleted(
  library: WalletLibrary,
  id: string,
  trace: StrategyLibraryRecord,
): WalletLibrary {
  const index = library.entries.findIndex((entry) => entry.document.id === id);
  if (index === -1) return library;
  const entry = library.entries[index];
  if (entry.pending === 'delete') return replaceAt(library, index, []);
  // Récrit depuis : l'écriture repose sur la trace, et la fera revivre.
  return replaceAt(library, index, [{ ...entry, base: trace.version }]);
}

/**
 * Le compte a refusé une écriture ou une suppression périmée (`409 STALE_VERSION`). Il fait
 * autorité : sa version prend la place, et celle d'ici — telle qu'elle est **maintenant**, une
 * édition faite pendant l'envoi comprise — est gardée sous un nouvel `id` si elle diffère.
 */
export function applyConflict(
  library: WalletLibrary,
  id: string,
  current: StrategyLibraryRecord | null,
  newId: () => string,
  now: number,
): WalletLibrary {
  const index = library.entries.findIndex((entry) => entry.document.id === id);
  if (index === -1 || library.entries[index].pending === 'none') return library;

  const settled = yieldToAccount(library.entries[index], current, newId, now);
  return withJournal(replaceAt(library, index, settled.entries), settled.events);
}

// ── Enregistrer ce qu'on a édité ─────────────────────────────────────────────

/** Ce qu'un enregistrement a fait, et le document qui en résulte. */
export type SaveOutcome =
  /** Rangé à sa place. */
  | { kind: 'written'; document: StrategyDocument }
  /**
   * Le document a changé, ou disparu, depuis qu'il a été lu : ce qui est rangé reste, et l'édition
   * est gardée sous un nouvel `id`. `document` est cette copie.
   */
  | { kind: 'kept-as-copy'; document: StrategyDocument; since: 'changed' | 'deleted' }
  /** Le document a changé depuis, et rien n'avait été édité ici : celui qui est rangé reste. */
  | { kind: 'newer-kept'; document: StrategyDocument };

/**
 * Enregistre `document`, édité à partir de `read` — ce que l'éditeur a lu, ou ce qu'il a lui-même
 * enregistré en dernier ; `null` pour un document neuf.
 *
 * **On ne remplace que ce qu'on a lu.** Un passage de synchronisation peut apporter la version d'un
 * autre appareil pendant que l'éditeur est ouvert. La `base` avance alors avec elle : écrire
 * par-dessus partait à la bonne version, le compte l'acceptait sans `409`, et le travail de l'autre
 * appareil disparaissait sans un mot (éprouvé le 2026-12-06). C'est la règle des paires
 * (`writePair` : la version est celle lue, jamais la plus récente), appliquée au contenu et non à la
 * version : nos propres écritures font avancer la version sans que rien n'ait changé sous l'éditeur.
 *
 * Le désaccord se règle comme les autres (`yieldToAccount`) : ce qui est rangé garde l'`id`.
 */
export function applySave(
  library: WalletLibrary,
  document: StrategyDocument,
  read: StrategyDocument | null,
  newId: () => string,
  now: number,
): { library: WalletLibrary; outcome: SaveOutcome } {
  const stored = library.entries.find(
    (entry) => entry.document.id === document.id && entry.pending !== 'delete',
  )?.document;

  if (read === null ? stored === undefined : stored !== undefined && sameContent(stored, read)) {
    // L'origine est celle qui est rangée : le compte seul l'écrit, jamais l'éditeur.
    const written: StrategyDocument = {
      ...withoutOrigin(document),
      ...(stored?.forkedFrom !== undefined ? { forkedFrom: stored.forkedFrom } : {}),
    };
    return {
      library: withLocalWrite(library, written),
      outcome: { kind: 'written', document: written },
    };
  }

  if (stored !== undefined) {
    // Le même travail, arrivé d'ailleurs : ce qu'on demande de ranger l'est déjà.
    if (sameContent(stored, document)) {
      return { library, outcome: { kind: 'written', document: stored } };
    }
    if (read !== null && sameContent(read, document)) {
      return { library, outcome: { kind: 'newer-kept', document: stored } };
    }
  }

  const copy = conflictCopyOf(document, newId, now);
  const since = stored === undefined ? 'deleted' : 'changed';
  return {
    library: withJournal(
      { ...library, entries: [...library.entries, { document: copy, base: 0, pending: 'write' }] },
      [
        keptAsCopyEvent(
          document,
          copy,
          `${since} on another device while it was being edited`,
          now,
        ),
      ],
    ),
    outcome: { kind: 'kept-as-copy', document: copy, since },
  };
}

/**
 * Supprime le document **tel qu'il a été lu** : la règle d'`applySave`. Une version arrivée pendant
 * que la confirmation était ouverte n'a pas été vue, et `removed` vaut `false`.
 */
export function applyRemoval(
  library: WalletLibrary,
  read: StrategyDocument,
): { library: WalletLibrary; removed: boolean } {
  const stored = library.entries.find((entry) => entry.document.id === read.id)?.document;
  if (stored !== undefined && !sameContent(stored, read)) return { library, removed: false };
  return { library: withLocalRemoval(library, read.id), removed: true };
}

// ── Les cas où l'on demande ──────────────────────────────────────────────────

/**
 * Ce que l'utilisateur a décidé des documents que le compte n'a plus (`PullResult.missing`) :
 * les retirer d'ici, ou les renvoyer au compte comme des créations.
 */
export function resolveMissing(
  library: WalletLibrary,
  ids: readonly string[],
  choice: 'remove' | 'send-back',
  now: number,
): WalletLibrary {
  const chosen = new Set(ids);
  const events: SyncEvent[] = [];
  const entries: LibraryEntry[] = [];

  for (const entry of library.entries) {
    if (!chosen.has(entry.document.id) || entry.pending !== 'none') {
      entries.push(entry);
      continue;
    }
    if (choice === 'remove') {
      events.push({ at: now, kind: 'removed-not-on-account', name: entry.document.name });
      continue;
    }
    // Une création, comme toute écriture à la version 0 : le compte refuse qu'elle porte une origine.
    events.push({
      at: now,
      kind: 'sent-back',
      name: entry.document.name,
      ...(entry.document.forkedFrom !== undefined ? { detail: ORIGIN_DROPPED } : {}),
    });
    entries.push({ document: withoutOrigin(entry.document), base: 0, pending: 'write' });
  }

  return withJournal({ ...library, entries }, events);
}

/**
 * Les `base` se rapportent à un autre service de comptes que celui configuré : elles ne veulent
 * plus rien dire. Tout redevient une écriture en attente, et la bibliothèque doit rejoindre le
 * nouveau compte, explicitement. Une suppression en attente était destinée à l'ancien : elle est
 * faite ici, il n'y a rien à dire au nouveau.
 */
export function resetForAnotherService(
  library: WalletLibrary,
  serviceUrl: string,
  now: number,
): WalletLibrary {
  const previous = library.account?.serviceUrl ?? 'none';
  return withJournal(
    {
      ...library,
      account: null,
      entries: library.entries
        .filter((entry) => entry.pending !== 'delete')
        .map((entry) => ({ document: entry.document, base: 0, pending: 'write' as const })),
    },
    [{ at: now, kind: 'service-changed', name: serviceUrl, detail: `was ${previous}` }],
  );
}

/** Un passage a tout relu et tout envoyé. */
export function withSyncedAt(library: WalletLibrary, now: number): WalletLibrary {
  return library.account
    ? { ...library, account: { ...library.account, lastSyncedAt: now } }
    : library;
}

/**
 * Le nom de la copie qui garde la version d'ici, daté à la minute de l'appareil. Tronqué pour
 * tenir dans `MAX_STRATEGY_NAME_LENGTH` : une copie que le compte refuserait pour son nom
 * resterait bloquée ici, en attente.
 */
export function conflictCopyName(name: string, now: number): string {
  const at = new Date(now);
  const pad = (value: number) => String(value).padStart(2, '0');
  const suffix = ` (conflict ${pad(at.getMonth() + 1)}-${pad(at.getDate())} ${pad(at.getHours())}:${pad(at.getMinutes())})`;
  return `${name.slice(0, MAX_STRATEGY_NAME_LENGTH - suffix.length).trimEnd()}${suffix}`;
}

// ── Interne ──────────────────────────────────────────────────────────────────

/** Une suppression en attente au moment de joindre visait un autre compte : elle est faite ici. */
function joinableEntries(library: WalletLibrary): LibraryEntry[] {
  return library.entries.filter((entry) => entry.pending !== 'delete');
}

function joinOutcomeOf(
  entry: LibraryEntry,
  record: StrategyLibraryRecord | undefined,
): JoinOutcome {
  if (record === undefined) return 'added';
  if (!sameContent(entry.document, record)) return 'kept-as-copy';
  return record.deletedAt === null ? 'already-present' : 'deleted-on-account';
}

/**
 * La règle unique d'un désaccord avec le compte : sa version prend la place sous le même `id` (ou
 * rien, s'il l'a supprimée ou ne l'a plus), et celle d'ici, si elle diffère et n'était pas une
 * suppression, devient une copie à envoyer.
 */
function yieldToAccount(
  entry: LibraryEntry,
  current: StrategyLibraryRecord | null,
  newId: () => string,
  now: number,
): { entries: LibraryEntry[]; events: SyncEvent[] } {
  const live = current !== null && current.deletedAt === null ? current : null;
  const inPlace: LibraryEntry[] = live
    ? [{ document: documentOfRecord(live), base: live.version, pending: 'none' }]
    : [];

  if (entry.pending === 'delete') {
    return {
      entries: inPlace,
      events: live
        ? [
            {
              at: now,
              kind: 'deletion-not-applied',
              name: live.name,
              detail: 'changed on another device in the meantime',
            },
          ]
        : [],
    };
  }

  if (current !== null && sameContent(entry.document, current)) {
    // Le compte range déjà ce contenu — la réponse d'une écriture acceptée s'était perdue, ou
    // l'autre appareil a fait la même chose. Rien à garder en plus.
    return {
      entries: inPlace,
      events: live ? [] : [{ at: now, kind: 'deleted-on-account', name: entry.document.name }],
    };
  }

  const copy = conflictCopyOf(entry.document, newId, now);
  const reason =
    current === null
      ? 'no longer on the account'
      : current.deletedAt !== null
        ? 'deleted on another device'
        : `changed on another device (version ${current.version})`;

  return {
    entries: [...inPlace, { document: copy, base: 0, pending: 'write' }],
    events: [keptAsCopyEvent(entry.document, copy, reason, now)],
  };
}

/**
 * La copie qui garde une version d'ici. C'est une version de l'utilisateur, plus celle d'une
 * version publiée : elle part sans l'origine, que le document garde sous l'`id` d'origine.
 */
function conflictCopyOf(
  document: StrategyDocument,
  newId: () => string,
  now: number,
): StrategyDocument {
  return {
    ...withoutOrigin(document),
    id: newId(),
    name: conflictCopyName(document.name, now),
    createdAt: now,
    updatedAt: now,
  };
}

function keptAsCopyEvent(
  from: StrategyDocument,
  copy: StrategyDocument,
  reason: string,
  now: number,
): SyncEvent {
  return {
    at: now,
    kind: 'kept-as-copy',
    name: from.name,
    detail: `${reason}: this device's version is kept as “${copy.name}”${
      from.forkedFrom !== undefined ? `, ${ORIGIN_DROPPED}` : ''
    }`,
  };
}

function replaceAt(
  library: WalletLibrary,
  index: number,
  replacement: LibraryEntry[],
): WalletLibrary {
  return {
    ...library,
    entries: [
      ...library.entries.slice(0, index),
      ...replacement,
      ...library.entries.slice(index + 1),
    ],
  };
}

/**
 * Du JSON aux clés triées : deux objets égaux au contenu se comparent égaux, quel que soit l'ordre.
 * Partagé avec la provenance des paires (`pair-provenance.util.ts`), qui compare des stratégies
 * relues du compte, dont l'ordre des clés n'est pas celui qu'écrit l'app.
 */
export function canonicalJson(value: unknown): string {
  return JSON.stringify(value, (_key, item: unknown) =>
    item !== null && typeof item === 'object' && !Array.isArray(item)
      ? Object.fromEntries(
          Object.entries(item as Record<string, unknown>).sort(([a], [b]) => (a < b ? -1 : 1)),
        )
      : item,
  );
}
