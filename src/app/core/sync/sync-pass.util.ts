import { HttpErrorResponse } from '@angular/common/http';
import { canonicalJson } from '../utils/canonical-json.util';
import {
  withJournal,
  type CollectionShape,
  type SyncedCollection,
  type SyncedEntry,
  type SyncEvent,
} from './synced-collection.util';

/**
 * ============================================================================
 * 🔄 UN PASSAGE DE SYNCHRONISATION, DOCUMENT PAR DOCUMENT
 *
 * Le compte (`nest-mongo-user`) fait autorité quand on a une session ; cet
 * appareil, sinon. Une écriture porte la version sur laquelle elle repose, et le
 * compte refuse une écriture périmée (`409 STALE_VERSION`) en rendant ce qu'il
 * range.
 *
 * Ces règles sont celles de la bibliothèque de stratégies (étape 5c), extraites
 * le 2026-12-15 pour servir aussi les charts (étape 2 de
 * `docs/watchlist/account-sync.md`). **Ce qui diffère d'une collection à
 * l'autre est donné par elle** (`CollectionRules`) : surtout sa règle de
 * désaccord — une copie sous un nouvel `id` pour une stratégie, une fusion pour
 * un chart, qui ne peut pas avoir de double. La jonction et ce qu'on fait d'un
 * document en l'éditant restent aussi à chaque collection.
 *
 * Fonctions pures : `CollectionSync` appelle le compte et les applique à la
 * collection relue du stockage.
 * ============================================================================
 */

/** Ce que le compte rend de chaque document, trace de suppression comprise. */
export interface AccountRecord {
  /** Incrémentée par le compte à chaque écriture acceptée, suppression comprise ; 1 à la première. */
  version: number;
  /** ISO 8601 si le document est supprimé (une trace, contenu compris), `null` sinon. */
  deletedAt: string | null;
}

/** Ce qu'un désaccord laisse : les entrées qui prennent la place de celle d'ici, et le journal. */
export interface Settled<E> {
  entries: E[];
  events: SyncEvent[];
}

/** Ce qu'une collection fournit à ces règles, en plus de sa forme. */
export interface CollectionRules<
  D,
  R extends AccountRecord,
  E extends SyncedEntry<D>,
> extends CollectionShape<D, E> {
  recordIdOf(record: R): string;
  /** Le nom d'un document dans le journal : celui d'une stratégie, la paire d'un chart. */
  nameOf(document: D): string;
  /** Le document qu'une fiche du compte range, sans ce que le compte écrit pour lui-même. */
  documentOf(record: R): D;
  /** Même contenu à la lecture : ce qui décide si le journal dit qu'un document a changé. */
  sameContent(a: D, b: D): boolean;
  /**
   * Le compte range la version sur laquelle ce document repose déjà. Rend l'entrée telle quelle —
   * le même objet —, ou ce que la collection reprend du compte (l'origine d'une copie de stratégie).
   */
  atAccountVersion(entry: E, record: R): E;
  /** Après une écriture prise : ce que le document d'ici reprend de la version rangée. */
  afterWrite(document: D, record: R): D;
  /**
   * Un désaccord avec le compte, qui fait autorité : il a refusé une écriture ou une suppression
   * (`409`, `current` étant ce qu'il range, `null` s'il n'a plus rien), ou il range une version plus
   * ancienne que celle sur laquelle repose un document à jour. La règle de la collection : une
   * copie sous un nouvel `id` pour une stratégie, une fusion pour un chart.
   */
  settleDisagreement(entry: E, current: R | null, now: number): Settled<E>;
  /**
   * Un document renvoyé au compte comme une création, et ce que le journal en dit : une copie de
   * stratégie part sans son origine, que le compte refuserait.
   */
  asCreation(document: D): { document: D; detail?: string };
  /**
   * Un changement en attente que l'utilisateur doit trancher avant qu'il parte : le conflit d'un
   * chart, que la fusion ne choisit pas (étape 5b). Il n'est **pas envoyé**, et le passage ne se
   * dit pas complet tant qu'il attend. Une collection qui ne demande jamais rien l'omet.
   */
  held?(entry: E): boolean;
}

/** Le même document, dates comprises : ce qui a été envoyé est-il encore ce qui est rangé ici ? */
export function sameDocument(a: unknown, b: unknown): boolean {
  return canonicalJson(a) === canonicalJson(b);
}

/**
 * Où en est la synchronisation du wallet courant, pendant cette session.
 *
 * Sans session, rien ne part et l'écran le dit à partir de la collection elle-même (ce qui attend,
 * le compte rejoint ou non) : cet état ne décrit que les passages faits avec une session.
 */
export type SyncPhase<P> =
  /** Aucun passage encore. */
  | { kind: 'idle' }
  | { kind: 'syncing' }
  /** Le dernier passage a relu le compte et envoyé ce qu'il pouvait. */
  | { kind: 'synced'; at: number }
  /**
   * Le dernier passage a envoyé ce qu'il pouvait, sans relire le compte (`CollectionSync.send`) :
   * ce qui est ici est sur le compte, ce qu'un autre appareil a changé n'est pas encore ici.
   */
  | { kind: 'sent'; at: number }
  /** Cet appareil n'a pas encore rejoint le compte, et la jonction enverrait quelque chose. */
  | { kind: 'join-needed'; plan: P }
  /** Le compte a refusé le jeton (`401`) : il faut se reconnecter. */
  | { kind: 'signed-out' }
  /** Le passage s'est arrêté : réseau, service, stockage. Ce qui attend attend toujours. */
  | { kind: 'failed'; message: string };

// ── Les réponses du compte ──────────────────────────────────────────────────

/** Ce qu'un refus du compte veut dire pour la synchronisation. */
export type SyncFailure<R> =
  /** `409 STALE_VERSION` : le compte range autre chose, rendu dans `current`. */
  | { kind: 'conflict'; current: R | null }
  /** `400` : le document ne passe pas le contrôle du contrat. Il reste ici, en attente. */
  | { kind: 'rejected'; message: string }
  /** `409`, collection pleine : le compte n'en prend pas de nouveau. */
  | { kind: 'full'; message: string }
  /** `401` : plus de jeton valide. Tout reste en attente jusqu'à la prochaine connexion. */
  | { kind: 'unauthorized' }
  /** Le reste : réseau, `500`, réponse inattendue. Le passage s'arrête, rien n'est perdu. */
  | { kind: 'failed'; message: string };

/**
 * Les codes de refus propres à une collection, et ce que l'écran dit si le compte n'envoie pas de
 * message. `STALE_VERSION` est commun : c'est le mécanisme lui-même.
 */
export interface AccountRefusals {
  full: { code: string; fallback: string };
  rejected: { code: string; fallback: string };
}

export function syncFailureOf<R>(error: unknown, refusals: AccountRefusals): SyncFailure<R> {
  if (!(error instanceof HttpErrorResponse)) {
    return { kind: 'failed', message: error instanceof Error ? error.message : String(error) };
  }

  const body = (error.error ?? null) as {
    code?: unknown;
    message?: string;
    current?: R | null;
  } | null;
  if (error.status === 401) return { kind: 'unauthorized' };
  if (error.status === 409 && body?.code === 'STALE_VERSION') {
    return { kind: 'conflict', current: body.current ?? null };
  }
  if (error.status === 409 && body?.code === refusals.full.code) {
    return { kind: 'full', message: body.message ?? refusals.full.fallback };
  }
  if (error.status === 400 && body?.code === refusals.rejected.code) {
    return { kind: 'rejected', message: body.message ?? refusals.rejected.fallback };
  }
  if (error.status === 0) {
    return { kind: 'failed', message: 'The user service could not be reached.' };
  }
  const detail = typeof body?.message === 'string' ? `: ${body.message}` : '.';
  return { kind: 'failed', message: `The user service answered ${error.status}${detail}` };
}

// ── Un passage : relire le compte, puis envoyer ce qui attend ───────────────

export interface PullResult<C, D> {
  collection: C;
  /**
   * Les documents synchronisés autrefois que le compte n'a plus, **sans trace** de suppression. Le
   * contrat dit qu'il faut alors les retirer ici, le compte faisant autorité — mais un compte vide
   * ou remplacé y ressemble trait pour trait. Ils ne sont donc retirés qu'après confirmation
   * (`resolveMissing`), et restent intacts en attendant.
   */
  missing: D[];
}

/**
 * Ce que la liste du compte change ici, pour les documents **sans** écriture en attente — ceux qui
 * en ont une sont jugés par le compte quand elle part.
 */
export function applyPull<
  D,
  R extends AccountRecord,
  E extends SyncedEntry<D>,
  C extends SyncedCollection<E>,
>(
  collection: C,
  records: readonly R[],
  rules: CollectionRules<D, R, E>,
  now: number,
): PullResult<C, D> {
  const byId = new Map(records.map((record) => [rules.recordIdOf(record), record]));
  const entries: E[] = [];
  const events: SyncEvent[] = [];
  const missing: D[] = [];

  for (const entry of collection.entries) {
    const record = byId.get(rules.idOf(entry.document));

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
      events.push({ at: now, kind: 'deleted-on-account', name: rules.nameOf(entry.document) });
      continue;
    }
    if (record.version === entry.base) {
      entries.push(rules.atAccountVersion(entry, record));
      continue;
    }
    if (record.version > entry.base) {
      const document = rules.documentOf(record);
      if (!rules.sameContent(entry.document, document)) {
        const name = rules.nameOf(document);
        const was = rules.nameOf(entry.document);
        events.push({
          at: now,
          kind: 'updated-from-account',
          name,
          ...(name !== was ? { detail: `was “${was}”` } : {}),
        });
      }
      entries.push(rules.entry(document, record.version, 'none', document));
      continue;
    }
    // Le compte range une version **plus ancienne** que celle sur laquelle repose ce document : il
    // a été restauré, ou ce n'est plus le même. Il fait autorité, selon la règle de la collection.
    const settled = rules.settleDisagreement(entry, record, now);
    entries.push(...settled.entries);
    events.push(...settled.events);
  }

  const localIds = new Set(collection.entries.map((entry) => rules.idOf(entry.document)));
  for (const record of records) {
    if (record.deletedAt !== null || localIds.has(rules.recordIdOf(record))) continue;
    const document = rules.documentOf(record);
    entries.push(rules.entry(document, record.version, 'none', document));
    events.push({ at: now, kind: 'added-from-account', name: rules.nameOf(document) });
  }

  return { collection: withJournal({ ...collection, entries }, events), missing };
}

/**
 * Le compte a pris une écriture. Le document repose désormais sur sa version ; il ne redevient
 * « à jour » que s'il n'a pas changé ici pendant l'envoi.
 */
export function applyWritten<
  D,
  R extends AccountRecord,
  E extends SyncedEntry<D>,
  C extends SyncedCollection<E>,
>(
  collection: C,
  sent: D,
  record: R,
  rules: Pick<CollectionRules<D, R, E>, 'idOf' | 'entry' | 'documentOf' | 'afterWrite'>,
): C {
  const id = rules.idOf(sent);
  const index = collection.entries.findIndex((entry) => rules.idOf(entry.document) === id);
  const stored = rules.documentOf(record);
  if (index === -1) {
    // Supprimé ici pendant l'envoi d'une création : le compte le range maintenant, et le
    // retirer seulement d'ici le ferait revenir au passage suivant. La suppression part à son tour.
    return {
      ...collection,
      entries: [...collection.entries, rules.entry(sent, record.version, 'delete', stored)],
    };
  }

  const entry = collection.entries[index];
  const pending =
    entry.pending === 'delete' ? 'delete' : sameDocument(entry.document, sent) ? 'none' : 'write';
  return replaceAt(collection, index, [
    rules.entry(rules.afterWrite(entry.document, record), record.version, pending, stored),
  ]);
}

/** Le compte a pris une suppression : elle n'a plus rien à attendre ici. */
export function applyDeleted<
  D,
  R extends AccountRecord,
  E extends SyncedEntry<D>,
  C extends SyncedCollection<E>,
>(
  collection: C,
  id: string,
  trace: R,
  rules: Pick<CollectionRules<D, R, E>, 'idOf' | 'entry' | 'documentOf'>,
): C {
  const index = collection.entries.findIndex((entry) => rules.idOf(entry.document) === id);
  if (index === -1) return collection;
  const entry = collection.entries[index];
  if (entry.pending === 'delete') return replaceAt<E, C>(collection, index, []);
  // Récrit depuis : l'écriture repose sur la trace, et la fera revivre.
  return replaceAt(collection, index, [
    rules.entry(entry.document, trace.version, entry.pending, rules.documentOf(trace)),
  ]);
}

/**
 * Le compte a refusé une écriture ou une suppression périmée (`409 STALE_VERSION`). Il fait
 * autorité, et la règle de la collection décide de ce que devient la version d'ici — telle qu'elle
 * est **maintenant**, une édition faite pendant l'envoi comprise.
 */
export function applyConflict<
  D,
  R extends AccountRecord,
  E extends SyncedEntry<D>,
  C extends SyncedCollection<E>,
>(
  collection: C,
  id: string,
  current: R | null,
  rules: Pick<CollectionRules<D, R, E>, 'idOf' | 'settleDisagreement'>,
  now: number,
): C {
  const index = collection.entries.findIndex((entry) => rules.idOf(entry.document) === id);
  if (index === -1 || collection.entries[index].pending === 'none') return collection;

  const settled = rules.settleDisagreement(collection.entries[index], current, now);
  return withJournal(replaceAt(collection, index, settled.entries), settled.events);
}

// ── Les cas où l'on demande ──────────────────────────────────────────────────

/**
 * Ce que l'utilisateur a décidé des documents que le compte n'a plus (`PullResult.missing`) :
 * les retirer d'ici, ou les renvoyer au compte comme des créations.
 */
export function resolveMissing<
  D,
  R extends AccountRecord,
  E extends SyncedEntry<D>,
  C extends SyncedCollection<E>,
>(
  collection: C,
  ids: readonly string[],
  choice: 'remove' | 'send-back',
  rules: Pick<CollectionRules<D, R, E>, 'idOf' | 'entry' | 'nameOf' | 'asCreation'>,
  now: number,
): C {
  const chosen = new Set(ids);
  const events: SyncEvent[] = [];
  const entries: E[] = [];

  for (const entry of collection.entries) {
    if (!chosen.has(rules.idOf(entry.document)) || entry.pending !== 'none') {
      entries.push(entry);
      continue;
    }
    const name = rules.nameOf(entry.document);
    if (choice === 'remove') {
      events.push({ at: now, kind: 'removed-not-on-account', name });
      continue;
    }
    const creation = rules.asCreation(entry.document);
    events.push({
      at: now,
      kind: 'sent-back',
      name,
      ...(creation.detail !== undefined ? { detail: creation.detail } : {}),
    });
    entries.push(rules.entry(creation.document, 0, 'write', null));
  }

  return withJournal({ ...collection, entries }, events);
}

/**
 * Les `base` se rapportent à un autre service de comptes que celui configuré : elles ne veulent
 * plus rien dire. Tout redevient une écriture en attente, et la collection doit rejoindre le
 * nouveau compte, explicitement. Une suppression en attente était destinée à l'ancien : elle est
 * faite ici, il n'y a rien à dire au nouveau.
 */
export function resetForAnotherService<D, E extends SyncedEntry<D>, C extends SyncedCollection<E>>(
  collection: C,
  serviceUrl: string,
  shape: CollectionShape<D, E>,
  now: number,
): C {
  const previous = collection.account?.serviceUrl ?? 'none';
  return withJournal(
    {
      ...collection,
      account: null,
      entries: collection.entries
        .filter((entry) => entry.pending !== 'delete')
        .map((entry) => shape.entry(entry.document, 0, 'write', null)),
    },
    [{ at: now, kind: 'service-changed', name: serviceUrl, detail: `was ${previous}` }],
  );
}

function replaceAt<E extends SyncedEntry<unknown>, C extends SyncedCollection<E>>(
  collection: C,
  index: number,
  replacement: E[],
): C {
  return {
    ...collection,
    entries: [
      ...collection.entries.slice(0, index),
      ...replacement,
      ...collection.entries.slice(index + 1),
    ],
  };
}
