import { HttpErrorResponse } from '@angular/common/http';
import type { MarketplaceApiService } from '@services/marketplace-api.service';
import {
  checkMarketplaceImport,
  type MarketplaceImport,
  type PublishedStrategy,
  type StrategyLibraryRecord,
} from '@syldel/trading-shared-types';
import { defer, Observable, of, throwError } from 'rxjs';
import type { FakeStrategyLibraryApi } from './fake-strategy-library-api';

/**
 * Un `MarketplaceApiService` qui répond comme `nest-mongo-user` : copié de
 * `MarketplaceService.importCopy`, `marketplace-record.ts` et `strategy-errors.ts`, pas inventé.
 * L'ordre des contrôles est celui du serveur — le corps, **le rejeu d'abord**, la fiche, sa
 * version —, et la copie est rangée dans le même compte que la bibliothèque (`library`).
 *
 * ⚠️ Ce qu'il ne fait pas : la limite de 500 documents et le `401` (`failNext`).
 */
export class FakeMarketplaceApi implements Pick<MarketplaceApiService, 'list' | 'importCopy'> {
  listings: PublishedStrategy[] = [];
  readonly imports: { publishedId: string; id: string; version: number }[] = [];
  lists = 0;

  private failure: { error: HttpErrorResponse; stored: boolean } | null = null;

  constructor(private readonly library: FakeStrategyLibraryApi) {}

  /** La prochaine requête échoue. `stored` : le compte l'a traitée, seule la réponse est perdue. */
  failNext(status: number, { body = null as unknown, stored = false } = {}): void {
    this.failure = { error: new HttpErrorResponse({ status, error: body, url: 'fake' }), stored };
  }

  list(): Observable<PublishedStrategy[]> {
    return defer(() => {
      this.lists += 1;
      return this.answer(() => of(structuredClone(this.listings)));
    });
  }

  importCopy(publishedId: string, body: MarketplaceImport): Observable<StrategyLibraryRecord> {
    return defer(() => {
      this.imports.push({ publishedId, ...body });
      return this.answer(() => this.store(publishedId, body));
    });
  }

  private store(publishedId: string, body: MarketplaceImport): Observable<StrategyLibraryRecord> {
    const issues = checkMarketplaceImport(body);
    if (issues.length > 0) {
      const message = issues.map((issue) => issue.message).join(' ');
      return refusal(400, { code: 'INVALID_IMPORT_REQUEST', message, issues });
    }
    const existing = this.library.find(body.id);
    if (existing !== null) {
      const replayed =
        existing.deletedAt === null &&
        existing.forkedFrom?.publishedId === publishedId &&
        existing.forkedFrom.version === body.version;
      return replayed
        ? of(existing)
        : refusal(409, { code: 'STALE_VERSION', message: 'Nothing imported.', current: existing });
    }
    const listing = this.listings.find((candidate) => candidate.publishedId === publishedId);
    if (!listing) {
      return refusal(404, {
        code: 'UNKNOWN_PUBLISHED_STRATEGY',
        message: `The marketplace has no strategy published under "${publishedId}".`,
        publishedId,
      });
    }
    if (listing.version !== body.version) {
      return refusal(409, {
        code: 'STALE_PUBLISHED_VERSION',
        message: `Nothing imported: ${publishedId} moved on to version ${listing.version}.`,
        current: structuredClone(listing),
      });
    }
    const { name, description, block, schemaVersion, author, version } = listing;
    return of(
      this.library.importElsewhere({
        id: body.id,
        name,
        description,
        block,
        createdAt: 1,
        updatedAt: 1,
        schemaVersion,
        forkedFrom: { publishedId, version, name, author },
      }),
    );
  }

  private answer<T>(reply: () => Observable<T>): Observable<T> {
    const failure = this.failure;
    if (failure === null) return reply();
    this.failure = null;
    if (failure.stored) reply().subscribe();
    return throwError(() => failure.error);
  }
}

function refusal(status: number, body: unknown): Observable<never> {
  return throwError(() => new HttpErrorResponse({ status, error: body, url: 'fake' }));
}

export function publishedStrategy(change: Partial<PublishedStrategy> = {}): PublishedStrategy {
  return {
    publishedId: 'pub_5b0e7c1a-2f3d-4e8b-9a6c-1d2e3f4a5b6c',
    version: 1,
    name: 'Breakout',
    description: 'Buys a breakout.',
    block: { exitBehavior: 'STRATEGY_SIGNAL' },
    schemaVersion: 2,
    author: 'rabby_01',
    publishedAt: '2026-12-03T10:00:00.000Z',
    unpublishedAt: null,
    ...change,
  };
}
