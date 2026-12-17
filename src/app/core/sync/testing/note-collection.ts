import { HttpErrorResponse, HttpHeaders, HttpResponse } from '@angular/common/http';
import { Observable, of, tap, throwError } from 'rxjs';
import type { CollectionApi, CollectionStore } from '../collection-sync';
import { conditionalList, type ListReply } from '../conditional-list.util';
import type { AccountRecord, CollectionRules, Settled } from '../sync-pass.util';
import type { SyncedCollection, SyncedEntry } from '../synced-collection.util';

/**
 * ============================================================================
 * 🧪 UNE COLLECTION D'ESSAI POUR LE MÉCANISME COMMUN
 *
 * Ni une stratégie ni un chart, exprès : le mécanisme ne doit dépendre de rien
 * de ce qui leur est propre. Elle a ce qui distingue les charts des stratégies,
 * pour l'éprouver avant qu'ils ne s'y branchent :
 *
 * - son entrée garde **le contenu de la version** sur laquelle elle repose
 *   (`baseContent`), comme le `baseDocument` d'un chart ;
 * - un désaccord se règle **sous la même identité** — le texte du compte, puis
 *   celui d'ici —, comme la fusion d'un chart, et non par une copie.
 * ============================================================================
 */

export interface Note {
  key: string;
  text: string;
}

export interface NoteRecord extends Note, AccountRecord {}

export interface NoteEntry extends SyncedEntry<Note> {
  baseContent: Note | null;
}

export interface NoteCollection extends SyncedCollection<NoteEntry> {
  format: 1;
}

export const note = (key: string, text = key): Note => ({ key, text });

export const record = (
  key: string,
  text: string,
  version: number,
  deletedAt: string | null = null,
): NoteRecord => ({ key, text, version, deletedAt });

export const entry = (
  document: Note,
  base: number,
  pending: NoteEntry['pending'],
  baseContent: Note | null = base === 0 ? null : document,
): NoteEntry => ({ document, base, pending, baseContent });

export const notes = (
  entries: NoteEntry[],
  extra: Partial<NoteCollection> = {},
): NoteCollection => ({
  format: 1,
  entries,
  account: null,
  journal: [],
  journalReadAt: 0,
  ...extra,
});

const documentOf = (stored: NoteRecord): Note => ({ key: stored.key, text: stored.text });

/** Le désaccord d'une note : le texte du compte, puis celui d'ici, renvoyé à la version du compte. */
function mergeWithAccount(current: NoteEntry, account: NoteRecord | null): Settled<NoteEntry> {
  if (current.pending === 'delete') {
    return {
      entries:
        account && account.deletedAt === null
          ? [entry(documentOf(account), account.version, 'none')]
          : [],
      events: [],
    };
  }
  if (account === null) return { entries: [entry(current.document, 0, 'write')], events: [] };
  const merged =
    account.deletedAt === null
      ? { ...current.document, text: `${account.text}+${current.document.text}` }
      : current.document;
  return {
    entries: [
      {
        document: merged,
        base: account.version,
        pending: 'write',
        baseContent: documentOf(account),
      },
    ],
    events: [],
  };
}

export const NOTE_RULES: CollectionRules<Note, NoteRecord, NoteEntry> = {
  idOf: (document) => document.key,
  recordIdOf: (stored) => stored.key,
  nameOf: (document) => document.key,
  documentOf,
  sameContent: (a, b) => a.text === b.text,
  entry: (document, base, pending, baseContent) => ({ document, base, pending, baseContent }),
  atAccountVersion: (current) => current,
  afterWrite: (document) => document,
  settleDisagreement: (current, account) => mergeWithAccount(current, account),
  asCreation: (document) => ({ document, detail: 'as new' }),
};

/** Le stockage d'une collection, par wallet : une copie à chaque lecture, comme le JSON relu. */
export class NoteStore implements CollectionStore<NoteCollection> {
  readonly byWallet = new Map<string, NoteCollection>();
  address: string | null = '0xaaa';

  async walletAddress(): Promise<string | null> {
    return this.address;
  }

  async read(address: string): Promise<NoteCollection> {
    return structuredClone(this.byWallet.get(address) ?? notes([]));
  }

  async update(
    address: string,
    change: (collection: NoteCollection) => NoteCollection,
  ): Promise<NoteCollection> {
    const current = await this.read(address);
    const next = change(current);
    if (next !== current) this.byWallet.set(address, structuredClone(next));
    return next;
  }
}

/**
 * Le compte, aux règles de `nest-mongo-user` (`StrategiesService`) : une écriture à la version
 * attendue 0 est une création, refusée si l'identité existe, trace comprise ; un remplacement ou une
 * suppression à une autre version que celle rangée prend `409 STALE_VERSION` avec ce qui est rangé ;
 * une suppression laisse une trace, et la rejouer à sa version la rend telle quelle.
 */
export class FakeNoteAccount implements CollectionApi<Note, NoteRecord> {
  readonly records = new Map<string, NoteRecord>();
  readonly writes: { key: string; expectedVersion: number }[] = [];
  /** Une réponse imposée à la prochaine écriture ou suppression, à la place de la règle. */
  failNext: HttpErrorResponse | null = null;
  /** Appelé avant chaque écriture : un autre appareil qui écrit entre-temps. */
  beforeWrite: ((key: string) => void) | null = null;
  /** Combien de fois la liste a été lue, sous condition ou non. */
  listReads = 0;

  seed(...stored: NoteRecord[]): void {
    for (const one of stored) this.records.set(one.key, one);
  }

  list(): Observable<NoteRecord[]> {
    this.listReads += 1;
    return of(this.body());
  }

  /** La liste telle que le compte la sérialise : une copie, dans l'ordre où il range. */
  protected body(): NoteRecord[] {
    return [...this.records.values()].map((one) => ({ ...one }));
  }

  write(document: Note, expectedVersion: number): Observable<NoteRecord> {
    this.writes.push({ key: document.key, expectedVersion });
    const forced = this.takeFailure();
    if (forced) return throwError(() => forced);
    this.beforeWrite?.(document.key);

    const current = this.records.get(document.key) ?? null;
    if (expectedVersion === 0 ? current !== null : current?.version !== expectedVersion) {
      return throwError(() => stale(current));
    }
    const written = { ...document, version: expectedVersion + 1, deletedAt: null };
    this.records.set(document.key, written);
    return of({ ...written });
  }

  remove(key: string, expectedVersion: number): Observable<NoteRecord> {
    const forced = this.takeFailure();
    if (forced) return throwError(() => forced);

    const current = this.records.get(key) ?? null;
    if (current?.version === expectedVersion && current.deletedAt === null) {
      const trace = { ...current, version: current.version + 1, deletedAt: '2026-12-15T00:00:00Z' };
      this.records.set(key, trace);
      return of({ ...trace });
    }
    if (current?.version === expectedVersion) return of({ ...current });
    return throwError(() => stale(current));
  }

  private takeFailure(): HttpErrorResponse | null {
    const failure = this.failNext;
    this.failNext = null;
    return failure;
  }
}

/**
 * Le même compte, lu sous condition comme `nest-mongo-user` le fait par Express — mesuré le
 * 2026-12-15, figé par son `test/charts.e2e-spec.ts` : un ETag faible, calculé sur le corps, opaque
 * pour l'app ; renvoyé tel quel dans `If-None-Match`, un `304` sans corps. Ce `304`, Angular le rend
 * en `HttpErrorResponse` au corps `null` (lu dans `@angular/common` 21.2), et la réponse passe par
 * `conditionalList`, comme celle des vraies routes.
 */
export class ConditionalNoteAccount extends FakeNoteAccount {
  /** L'ETag envoyé à chaque lecture, `null` sans `If-None-Match`. */
  readonly sentEtags: (string | null)[] = [];
  /** Ce que chaque lecture a rendu. */
  readonly replies: ListReply<NoteRecord>['kind'][] = [];
  /** `false` : un compte dont CORS ne laisse pas lire l'ETag (`Access-Control-Expose-Headers`). */
  exposesEtag = true;

  listIfChanged(etag: string | null): Observable<ListReply<NoteRecord>> {
    this.listReads += 1;
    this.sentEtags.push(etag);
    const body = this.body();
    const tag = weakEtagOf(JSON.stringify(body));
    const headers = new HttpHeaders(this.exposesEtag ? { ETag: tag } : {});
    const response: Observable<HttpResponse<NoteRecord[]>> =
      etag === tag
        ? throwError(
            () =>
              new HttpErrorResponse({
                status: 304,
                statusText: 'Not Modified',
                error: null,
                headers,
              }),
          )
        : of(new HttpResponse({ status: 200, statusText: 'OK', body, headers }));
    return conditionalList(response, etag).pipe(tap((reply) => this.replies.push(reply.kind)));
  }
}

/** Un ETag faible sur un corps, comme Express : sa longueur et une empreinte (FNV-1a ici). */
function weakEtagOf(text: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return `W/"${text.length.toString(16)}-${hash.toString(16)}"`;
}

/** Le refus d'une écriture périmée, tel que le compte le rend. */
export function stale(current: NoteRecord | null): HttpErrorResponse {
  return new HttpErrorResponse({
    status: 409,
    error: { code: 'STALE_VERSION', message: 'stale', current },
  });
}

export const NOTE_REFUSALS = {
  full: { code: 'NOTES_FULL', fallback: 'The account holds too many notes.' },
  rejected: { code: 'INVALID_NOTE', fallback: 'The account refused the note.' },
};
