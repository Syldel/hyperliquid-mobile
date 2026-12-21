import { HttpErrorResponse } from '@angular/common/http';
import {
  checkChartLayoutCoin,
  checkChartLayoutExpectedVersion,
  checkChartLayoutWrite,
  MAX_CHART_LAYOUTS,
  type ChartLayoutConflict,
  type ChartLayoutIssue,
  type ChartLayoutRejection,
  type ChartLayoutsFull,
} from '@syldel/trading-shared-types';
import { defer, Observable, of, switchMap, throwError } from 'rxjs';
import type { ChartLayoutApiService } from '../../features/secure/watchlist/services/chart-layout-api.service';
import type {
  WatchlistItem,
  WatchlistLayout,
} from '../../features/secure/watchlist/models/watchlist-item.model';
import type { ChartRecord } from '../../features/secure/watchlist/utils/chart-sync.util';

/**
 * ============================================================================
 * Un `ChartLayoutApiService` qui répond comme `nest-mongo-user` (étape 4b)
 *
 * Copié de `src/charts/charts.service.ts`, `chart-layout-errors.ts`,
 * `chart-layout-record.ts` et `src/versioned-documents/versioned-document-store.ts`
 * de ce dépôt, pas inventé :
 *
 * - le corps d'un `PUT` est jugé par `checkChartLayoutWrite(corps, paire de la
 *   requête)` ; un `DELETE`, par `checkChartLayoutCoin` et
 *   `checkChartLayoutExpectedVersion(…, 1)`. Un refus rend `400
 *   INVALID_CHART_LAYOUT`, ses messages joints par une espace ;
 * - une création (version attendue 0) d'une paire déjà rangée, trace comprise,
 *   rend `409 STALE_VERSION` avec ce qui est rangé ; la limite de 200 charts
 *   compte les traces, et une paire déjà rangée passe avant elle ;
 * - un remplacement n'aboutit qu'à la version rangée, trace comprise — il la
 *   fait alors revivre —, réécrit tous les champs, incrémente la version et
 *   date `storedAt` ;
 * - une suppression marque un chart **vivant** à la version attendue (contenu
 *   gardé, version + 1) ; une trace supprimée à sa version est rendue telle
 *   quelle ; le reste rend `409` avec `current`, `null` si rien n'est rangé ;
 * - les messages des refus sont ceux du serveur, au mot près.
 *
 * ⚠️ Ce qu'il ne fait pas : la purge à 90 jours, le `401` d'un jeton absent
 * (`failNext`), l'ETag et le `304`, que le navigateur résout sans l'app.
 *
 * Comme `HttpClient`, rien ne part avant la souscription (`defer`), et un refus
 * est un `Observable` qui échoue, jamais une exception levée à l'appel.
 * ============================================================================
 */
export class FakeChartLayoutApi implements Pick<
  ChartLayoutApiService,
  'list' | 'write' | 'remove'
> {
  /** Ce que le compte range, traces comprises, dans l'ordre où il l'a reçu. */
  records: ChartRecord[] = [];

  /** Les requêtes reçues, dans l'ordre. */
  readonly calls: { method: 'GET' | 'PUT' | 'DELETE'; coin?: string; expectedVersion?: number }[] =
    [];

  private readonly failures: { error: HttpErrorResponse; method?: 'GET' | 'PUT' | 'DELETE' }[] = [];
  private clock = Date.parse('2026-12-21T12:00:00.000Z');
  /** Appelé juste avant que le compte réponde : ce qui se passe ici pendant la requête. */
  beforeAnswer: ((call: FakeChartLayoutApi['calls'][number]) => Promise<void> | void) | null = null;

  /** Un échec à rendre à la prochaine requête, ou à la prochaine de cette méthode. */
  failNext(error: HttpErrorResponse, method?: 'GET' | 'PUT' | 'DELETE'): void {
    this.failures.push({ error, method });
  }

  /** Ce qu'un autre appareil fait : une écriture acceptée par le compte, sans passer par l'app. */
  writeElsewhere(document: WatchlistItem): ChartRecord {
    const index = this.records.findIndex((record) => record.coin === document.coin);
    const version = index === -1 ? 1 : this.records[index].version + 1;
    const written = this.stamp(document, version, null);
    if (index === -1) this.records.push(written);
    else this.records[index] = written;
    return structuredClone(written);
  }

  list(): Observable<ChartRecord[]> {
    return this.answer({ method: 'GET' }, () => of(structuredClone(this.records)));
  }

  write(document: WatchlistItem, expectedVersion: number): Observable<ChartRecord> {
    return this.answer({ method: 'PUT', coin: document.coin, expectedVersion }, () => {
      const issues = checkChartLayoutWrite({ document, expectedVersion }, document.coin);
      if (issues.length > 0) return throwError(() => invalid(issues));

      const index = this.records.findIndex((record) => record.coin === document.coin);
      const stored = index === -1 ? null : this.records[index];
      if (expectedVersion === 0) {
        if (this.records.length >= MAX_CHART_LAYOUTS) {
          return throwError(() => (stored !== null ? stale(stored) : full()));
        }
        if (stored !== null) return throwError(() => stale(stored));
        const created = this.stamp(document, 1, null);
        this.records.push(created);
        return of(structuredClone(created));
      }
      if (stored === null || stored.version !== expectedVersion) {
        return throwError(() => stale(stored));
      }
      const replaced = this.stamp(document, stored.version + 1, null);
      this.records[index] = replaced;
      return of(structuredClone(replaced));
    });
  }

  remove(coin: string, expectedVersion: number): Observable<ChartRecord> {
    return this.answer({ method: 'DELETE', coin, expectedVersion }, () => {
      const issues = [
        ...checkChartLayoutCoin(coin),
        ...checkChartLayoutExpectedVersion(expectedVersion, 1),
      ];
      if (issues.length > 0) return throwError(() => invalid(issues));

      const index = this.records.findIndex((record) => record.coin === coin);
      const stored = index === -1 ? null : this.records[index];
      if (stored !== null && stored.version === expectedVersion && stored.deletedAt === null) {
        const trace = { ...stored, version: stored.version + 1, deletedAt: this.now() };
        trace.storedAt = trace.deletedAt;
        this.records[index] = trace;
        return of(structuredClone(trace));
      }
      if (stored !== null && stored.deletedAt !== null && stored.version === expectedVersion) {
        return of(structuredClone(stored));
      }
      return throwError(() => stale(stored));
    });
  }

  private answer<T>(
    call: FakeChartLayoutApi['calls'][number],
    reply: () => Observable<T>,
  ): Observable<T> {
    return defer(async () => {
      this.calls.push(call);
      await this.beforeAnswer?.(call);
    }).pipe(
      switchMap(() => {
        const at = this.failures.findIndex(
          (failure) => failure.method === undefined || failure.method === call.method,
        );
        if (at !== -1) {
          const [{ error }] = this.failures.splice(at, 1);
          return throwError(() => error);
        }
        return reply();
      }),
    );
  }

  private stamp(document: WatchlistItem, version: number, deletedAt: string | null): ChartRecord {
    const { coin, interval, addedAt, updatedAt, schemaVersion, layout } = structuredClone(document);
    return {
      coin,
      interval,
      addedAt,
      updatedAt,
      schemaVersion,
      layout,
      version,
      storedAt: this.now(),
      deletedAt,
    };
  }

  private now(): string {
    this.clock += 1_000;
    return new Date(this.clock).toISOString();
  }
}

function invalid(issues: ChartLayoutIssue[]): HttpErrorResponse {
  const error: ChartLayoutRejection = {
    code: 'INVALID_CHART_LAYOUT',
    message: issues.map((issue) => issue.message).join(' '),
    issues,
  };
  return new HttpErrorResponse({ status: 400, error, url: 'fake' });
}

/** `staleChartLayoutMessage` du serveur, au mot près. */
function stale(current: ChartRecord | null): HttpErrorResponse {
  const message =
    current === null
      ? 'The account holds no chart for this pair: it was never stored, or its removal trace was purged.'
      : current.deletedAt !== null
        ? `The ${current.coin} chart was removed from the watchlist elsewhere: the account holds its trace, version ${current.version}.`
        : `The ${current.coin} chart changed elsewhere: the account holds version ${current.version}.`;
  const error: ChartLayoutConflict<WatchlistLayout> = {
    code: 'STALE_VERSION',
    message,
    current: current === null ? null : structuredClone(current),
  };
  return new HttpErrorResponse({ status: 409, error, url: 'fake' });
}

function full(): HttpErrorResponse {
  const error: ChartLayoutsFull = {
    code: 'CHART_LAYOUTS_FULL',
    message: `The account already holds ${MAX_CHART_LAYOUTS} charts, removal traces included: the limit.`,
    limit: MAX_CHART_LAYOUTS,
  };
  return new HttpErrorResponse({ status: 409, error, url: 'fake' });
}
