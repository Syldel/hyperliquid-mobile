import * as pass from '@sync/sync-pass.util';
import { MAX_STRATEGY_NAME_LENGTH, type StrategyLibraryRecord } from '@syldel/trading-shared-types';
import { canonicalJson } from '@utils/canonical-json.util';
import { withoutOrigin, type StrategyDocument } from '../models/strategy-document.model';
import {
  LIBRARY_SHAPE,
  withJournal,
  withLocalRemoval,
  withLocalWrite,
  type LibraryEntry,
  type SyncEvent,
  type WalletLibrary,
} from './library-state.util';

/**
 * Déplacé dans `core/utils/` le 2026-12-15 ; réexporté d'ici pour ce qui le lisait déjà ici (la
 * provenance des paires).
 */
export { canonicalJson };
export { sameDocument } from '@sync/sync-pass.util';
export { withSyncedAt } from '@sync/synced-collection.util';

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
 * **Le mécanisme est commun depuis le 2026-12-15** (`core/sync/`), pour servir
 * aussi les charts de la watchlist, qui règlent un désaccord par une fusion.
 * Ce fichier garde ce qui est propre aux stratégies — la copie en conflit,
 * l'origine d'une copie de la marketplace, la jonction, l'enregistrement depuis
 * l'éditeur — et donne au mécanisme commun ses règles (`strategyRules`). Les
 * fonctions d'avant restent exportées d'ici, sous les mêmes noms.
 *
 * Fonctions pures : `StrategyLibrarySyncService` appelle le compte et les
 * applique à la bibliothèque relue du stockage.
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

/** Où en est la synchronisation de la bibliothèque du wallet courant : voir `SyncPhase`. */
export type LibrarySyncPhase = pass.SyncPhase<JoinPlan>;

// ── Les réponses du compte ──────────────────────────────────────────────────

/** Ce qu'un refus du compte veut dire pour la synchronisation : voir `SyncFailure`. */
export type LibraryFailure = pass.SyncFailure<StrategyLibraryRecord>;

/** Les refus propres à la bibliothèque, codes du contrat `strategy-library.ts`. */
const LIBRARY_REFUSALS: pass.AccountRefusals = {
  full: { code: 'STRATEGY_LIBRARY_FULL', fallback: 'The account library is full.' },
  rejected: { code: 'INVALID_STRATEGY_DOCUMENT', fallback: 'The account refused the document.' },
};

export function libraryFailureOf(error: unknown): LibraryFailure {
  return pass.syncFailureOf(error, LIBRARY_REFUSALS);
}

// ── Ce que les stratégies donnent au mécanisme commun ────────────────────────

/** Les règles d'une stratégie, sauf celle d'un désaccord, qui fabrique des `id`. */
const STRATEGY_RULES: Omit<
  pass.CollectionRules<StrategyDocument, StrategyLibraryRecord, LibraryEntry>,
  'settleDisagreement'
> = {
  ...LIBRARY_SHAPE,
  recordIdOf: (record) => record.id,
  nameOf: (document) => document.name,
  documentOf: documentOfRecord,
  sameContent,
  atAccountVersion: (entry, record) => {
    const document = withAccountOrigin(entry.document, record);
    return document === entry.document ? entry : { ...entry, document };
  },
  afterWrite: withAccountOrigin,
  // Une création, comme toute écriture à la version 0 : le compte refuse qu'elle porte une origine.
  asCreation: (document) => ({
    document: withoutOrigin(document),
    ...(document.forkedFrom !== undefined ? { detail: ORIGIN_DROPPED } : {}),
  }),
};

/**
 * Les règles d'une stratégie pour le mécanisme commun (`core/sync/`). **Un désaccord se règle comme
 * Joplin** : la version du compte garde l'`id`, celle d'ici devient une copie sous `newId()` — voir
 * `yieldToAccount`.
 */
export function strategyRules(
  newId: () => string,
): pass.CollectionRules<StrategyDocument, StrategyLibraryRecord, LibraryEntry> {
  return {
    ...STRATEGY_RULES,
    settleDisagreement: (entry, current, now) => yieldToAccount(entry, current, newId, now),
  };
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
  /** Synchronisés autrefois, absents du compte sans trace : voir `pass.PullResult`. */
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
  const result = pass.applyPull(library, records, strategyRules(newId), now);
  return { library: result.collection, missing: result.missing };
}

/**
 * Le compte a pris une écriture. Le document repose désormais sur sa version ; il ne redevient
 * « à jour » que s'il n'a pas changé ici pendant l'envoi. Un remplacement qui omet l'origine —
 * envoyé par un document lu avant 5e2a — la laisse au compte, qui la rend : le document d'ici la
 * reprend, sans redevenir une écriture en attente.
 */
export function applyWritten(
  library: WalletLibrary,
  sent: StrategyDocument,
  record: StrategyLibraryRecord,
): WalletLibrary {
  return pass.applyWritten(library, sent, record, STRATEGY_RULES);
}

/** Le compte a pris une suppression : elle n'a plus rien à attendre ici. */
export function applyDeleted(
  library: WalletLibrary,
  id: string,
  trace: StrategyLibraryRecord,
): WalletLibrary {
  return pass.applyDeleted(library, id, trace, STRATEGY_RULES);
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
  return pass.applyConflict(library, id, current, strategyRules(newId), now);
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
 * les retirer d'ici, ou les renvoyer au compte comme des créations, sans leur origine.
 */
export function resolveMissing(
  library: WalletLibrary,
  ids: readonly string[],
  choice: 'remove' | 'send-back',
  now: number,
): WalletLibrary {
  return pass.resolveMissing(library, ids, choice, STRATEGY_RULES, now);
}

/**
 * Les `base` se rapportent à un autre service de comptes que celui configuré : voir
 * `pass.resetForAnotherService`.
 */
export function resetForAnotherService(
  library: WalletLibrary,
  serviceUrl: string,
  now: number,
): WalletLibrary {
  return pass.resetForAnotherService(library, serviceUrl, LIBRARY_SHAPE, now);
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
