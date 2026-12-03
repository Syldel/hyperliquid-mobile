import { HttpErrorResponse } from '@angular/common/http';
import {
  checkForkedFromChange,
  checkStrategyLibraryExpectedVersion,
  checkStrategyLibraryWrite,
  MAX_STRATEGY_LIBRARY_DOCUMENTS,
  type StrategyForkOrigin,
  type StrategyLibraryConflict,
  type StrategyLibraryDocument,
  type StrategyLibraryFull,
  type StrategyLibraryIssue,
  type StrategyLibraryRecord,
  type StrategyLibraryRejection,
} from '@syldel/trading-shared-types';
import { defer, Observable, of, switchMap, throwError } from 'rxjs';
import type { StrategyLibraryApiService } from '@services/strategy-library-api.service';

/**
 * ============================================================================
 * Un `StrategyLibraryApiService` qui répond comme `nest-mongo-user` (étape 5b)
 *
 * Copié de `src/strategies/strategies.service.ts`, `strategy-errors.ts` et
 * `strategy-record.ts` de ce dépôt, pas inventé :
 *
 * - le corps d'un `PUT` est jugé par `checkStrategyLibraryWrite`, le contrôle
 *   du contrat que le serveur applique ; la version d'un `DELETE` par
 *   `checkStrategyLibraryExpectedVersion(…, 1)` ;
 * - une création (version attendue 0) d'un `id` déjà rangé, trace comprise,
 *   rend `409 STALE_VERSION` avec ce qui est rangé ; la limite de 500
 *   documents compte les traces, et un `id` déjà rangé passe avant elle ;
 * - un remplacement n'aboutit qu'à la version rangée, trace comprise — il la
 *   fait alors revivre —, retire une description absente du corps, incrémente
 *   la version et date `storedAt` ;
 * - l'origine d'une copie (`forkedFrom`) n'est écrite que par le compte, à
 *   l'import (contrat 0.47.0) : une création qui en porte une est refusée par
 *   `checkStrategyLibraryWrite`, un remplacement qui l'omet la garde, un
 *   remplacement qui la change ou l'ajoute rend `400 FORKED_FROM_SET_BY_ACCOUNT`
 *   par `checkForkedFromChange` — et une version dépassée rend d'abord `409`.
 *   Une copie importée arrive par `importElsewhere`, comme l'import la range ;
 * - une suppression marque un document **vivant** à la version attendue
 *   (contenu gardé, version + 1) ; une trace supprimée à sa version est rendue
 *   telle quelle ; le reste rend `409` avec `current`, `null` si le compte n'a
 *   rien (jamais rangé, ou trace purgée) ;
 * - les messages des refus sont ceux du serveur, au mot près.
 *
 * ⚠️ Ce qu'il ne fait pas : la purge à 90 jours (`purge` la simule), le `401`
 * d'un jeton absent (`failNext`).
 *
 * Comme `HttpClient`, rien ne part avant la souscription (`defer`), et un
 * refus est un `Observable` qui échoue, jamais une exception levée à l'appel.
 * ============================================================================
 */
export class FakeStrategyLibraryApi implements Pick<
  StrategyLibraryApiService,
  'list' | 'write' | 'remove'
> {
  /** Ce que le compte range, traces comprises, dans l'ordre où il l'a reçu. */
  records: StrategyLibraryRecord[];

  /** Les requêtes reçues, dans l'ordre. */
  readonly calls: { method: 'GET' | 'PUT' | 'DELETE'; id?: string; expectedVersion?: number }[] =
    [];

  private readonly failures: { error: HttpErrorResponse; method?: 'GET' | 'PUT' | 'DELETE' }[] = [];
  private clock = Date.parse('2026-12-01T12:00:00.000Z');
  /** Appelé juste avant que le compte réponde à une requête : un geste fait ici pendant l'envoi. */
  beforeAnswer: ((call: FakeStrategyLibraryApi['calls'][number]) => Promise<void> | void) | null =
    null;

  constructor(records: StrategyLibraryRecord[] = []) {
    this.records = records.map((record) => structuredClone(record));
  }

  /**
   * Un échec à rendre à la prochaine requête (réseau coupé, `401`…), ou à la prochaine de cette
   * méthode : la liste passe, la première écriture échoue.
   */
  failNext(error: HttpErrorResponse, method?: 'GET' | 'PUT' | 'DELETE'): void {
    this.failures.push({ error, method });
  }

  /**
   * Ce qu'un autre appareil fait : une écriture acceptée par le compte, sans passer par l'écran.
   * Une origine que le compte refuserait fait échouer le test qui l'écrit, au lieu d'être rangée :
   * une copie de la marketplace naît de `importElsewhere`, jamais d'une écriture.
   */
  writeElsewhere(document: StrategyLibraryDocument): StrategyLibraryRecord {
    const index = this.records.findIndex((record) => record.id === document.id);
    const stored = index === -1 ? null : this.records[index];
    const issues =
      stored === null
        ? document.forkedFrom === undefined
          ? []
          : [{ message: 'A new document cannot carry an origin: use importElsewhere.' }]
        : checkForkedFromChange(stored.forkedFrom, document.forkedFrom);
    if (issues.length > 0) {
      throw new Error(
        `FakeStrategyLibraryApi: the account would refuse this write. ${issues[0].message}`,
      );
    }
    const version = stored === null ? 1 : stored.version + 1;
    const written = this.stamp(
      { ...document, forkedFrom: stored?.forkedFrom ?? document.forkedFrom },
      version,
      null,
    );
    if (index === -1) this.records.push(written);
    else this.records[index] = written;
    return structuredClone(written);
  }

  /**
   * Une copie importée de la marketplace (`POST /marketplace/:publishedId/import`), sur cet
   * appareil ou un autre : le compte la range en version 1, avec l'origine qu'il a posée.
   */
  importElsewhere(
    document: StrategyLibraryDocument & { forkedFrom: StrategyForkOrigin },
  ): StrategyLibraryRecord {
    if (this.records.some((record) => record.id === document.id)) {
      throw new Error(
        `FakeStrategyLibraryApi: the account already holds "${document.id}", it would refuse this import.`,
      );
    }
    const imported = this.stamp(document, 1, null);
    this.records.push(imported);
    return structuredClone(imported);
  }

  /** Une suppression faite sur un autre appareil : la trace, contenu gardé. */
  deleteElsewhere(id: string): StrategyLibraryRecord {
    const index = this.records.findIndex((record) => record.id === id);
    const stored = this.records[index];
    const now = this.tick();
    this.records[index] = { ...stored, version: stored.version + 1, storedAt: now, deletedAt: now };
    return structuredClone(this.records[index]);
  }

  /** L'index TTL a passé : la trace n'existe plus. */
  purge(id: string): void {
    this.records = this.records.filter((record) => record.id !== id);
  }

  find(id: string): StrategyLibraryRecord | null {
    const record = this.records.find((candidate) => candidate.id === id);
    return record ? structuredClone(record) : null;
  }

  list(): Observable<StrategyLibraryRecord[]> {
    return this.answer({ method: 'GET' }, () => of(structuredClone(this.records)));
  }

  write(
    document: StrategyLibraryDocument,
    expectedVersion: number,
  ): Observable<StrategyLibraryRecord> {
    const body = { document, expectedVersion };
    return this.answer({ method: 'PUT', id: document.id, expectedVersion }, () => {
      const issues = checkStrategyLibraryWrite(structuredClone(body), document.id);
      if (issues.length > 0) return refusal(invalidStrategyDocument(issues), 400);

      const current = this.find(document.id);
      if (expectedVersion === 0) {
        if (this.records.length >= MAX_STRATEGY_LIBRARY_DOCUMENTS) {
          if (current !== null) return refusal(staleStrategyVersion(current), 409);
          return refusal(strategyLibraryFull(), 409);
        }
        if (current !== null) return refusal(staleStrategyVersion(current), 409);
        const created = this.stamp(document, 1, null);
        this.records.push(created);
        return of(structuredClone(created));
      }

      // Filtré sur la version, trace comprise : écrire à la version d'une trace la fait revivre.
      if (current === null || current.version !== expectedVersion) {
        return refusal(staleStrategyVersion(current), 409);
      }
      // À la bonne version, l'origine envoyée doit être celle rangée ; absente, la rangée reste.
      const originIssues = checkForkedFromChange(current.forkedFrom, document.forkedFrom);
      if (originIssues.length > 0) return refusal(invalidStrategyDocument(originIssues), 400);
      const replaced = this.stamp(
        { ...document, forkedFrom: current.forkedFrom },
        current.version + 1,
        null,
      );
      this.records[this.records.findIndex((record) => record.id === document.id)] = replaced;
      return of(structuredClone(replaced));
    });
  }

  remove(id: string, expectedVersion: number): Observable<StrategyLibraryRecord> {
    return this.answer({ method: 'DELETE', id, expectedVersion }, () => {
      const issues = checkStrategyLibraryExpectedVersion(expectedVersion, 1);
      if (issues.length > 0) return refusal(invalidStrategyDocument(issues), 400);

      const current = this.find(id);
      if (current !== null && current.deletedAt === null && current.version === expectedVersion) {
        const now = this.tick();
        const trace = { ...current, version: current.version + 1, storedAt: now, deletedAt: now };
        this.records[this.records.findIndex((record) => record.id === id)] = trace;
        return of(structuredClone(trace));
      }
      // Une suppression rejouée après une coupure : la trace, telle quelle.
      if (current !== null && current.deletedAt !== null && current.version === expectedVersion) {
        return of(current);
      }
      return refusal(staleStrategyVersion(current), 409);
    });
  }

  private answer<T>(
    call: FakeStrategyLibraryApi['calls'][number],
    reply: () => Observable<T>,
  ): Observable<T> {
    return defer(async () => {
      this.calls.push(call);
      if (this.beforeAnswer) await this.beforeAnswer(call);
    }).pipe(
      switchMap(() => {
        const index = this.failures.findIndex(
          (failure) => failure.method === undefined || failure.method === call.method,
        );
        if (index === -1) return reply();
        const [{ error }] = this.failures.splice(index, 1);
        return throwError(() => error);
      }),
    );
  }

  private tick(): string {
    return new Date((this.clock += 1000)).toISOString();
  }

  /**
   * `toStrategyRecord` du serveur : `description` et `forkedFrom` n'apparaissent que s'ils ont été
   * écrits, l'origine recopiée champ par champ.
   */
  private stamp(
    document: StrategyLibraryDocument,
    version: number,
    deletedAt: string | null,
  ): StrategyLibraryRecord {
    const record: StrategyLibraryRecord = {
      id: document.id,
      name: document.name,
      block: structuredClone(document.block),
      createdAt: document.createdAt,
      updatedAt: document.updatedAt,
      schemaVersion: document.schemaVersion,
      version,
      storedAt: this.tick(),
      deletedAt,
    };
    if (document.description !== undefined) record.description = document.description;
    if (document.forkedFrom !== undefined) {
      const { publishedId, version: originVersion, name, author } = document.forkedFrom;
      record.forkedFrom = { publishedId, version: originVersion, name, author };
    }
    return record;
  }
}

/** Les corps des refus, au mot près (`strategy-errors.ts`). */
function invalidStrategyDocument(issues: StrategyLibraryIssue[]): StrategyLibraryRejection {
  return {
    code: 'INVALID_STRATEGY_DOCUMENT',
    message: issues.map((issue) => issue.message).join(' '),
    issues,
  };
}

function staleStrategyVersion(current: StrategyLibraryRecord | null): StrategyLibraryConflict {
  return {
    code: 'STALE_VERSION',
    message:
      current === null
        ? 'The account holds no strategy under this id: it was never stored, or its deletion trace was purged.'
        : current.deletedAt !== null
          ? `The strategy was deleted elsewhere: the account holds its trace, version ${current.version}.`
          : `The strategy changed elsewhere: the account holds version ${current.version}.`,
    current,
  };
}

function strategyLibraryFull(): StrategyLibraryFull {
  return {
    code: 'STRATEGY_LIBRARY_FULL',
    message: `The library already holds ${MAX_STRATEGY_LIBRARY_DOCUMENTS} documents, deletion traces included: the limit.`,
    limit: MAX_STRATEGY_LIBRARY_DOCUMENTS,
  };
}

function refusal(body: unknown, status: number): Observable<never> {
  return throwError(
    () => new HttpErrorResponse({ status, statusText: 'Error', error: body, url: 'fake' }),
  );
}

/** Un document comme le compte le rend, avec sa version. */
export function strategyRecord(
  document: StrategyLibraryDocument,
  version = 1,
  deletedAt: string | null = null,
): StrategyLibraryRecord {
  return { ...document, version, storedAt: '2026-12-01T10:00:00.000Z', deletedAt };
}
