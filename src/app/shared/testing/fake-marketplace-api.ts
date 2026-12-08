import { HttpErrorResponse } from '@angular/common/http';
import type { MarketplaceApiService } from '@services/marketplace-api.service';
import {
  checkMarketplaceImport,
  checkMarketplacePublish,
  hasPublishableDescription,
  type AccountPermission,
  type MarketplaceImport,
  type MarketplacePublish,
  type PublishedStrategy,
  type StrategyLibraryRecord,
} from '@syldel/trading-shared-types';
import { defer, Observable, of, throwError } from 'rxjs';
import type { FakeStrategyLibraryApi } from './fake-strategy-library-api';

/**
 * Un `MarketplaceApiService` qui répond comme `nest-mongo-user` : copié de
 * `MarketplaceService`, `marketplace-record.ts`, `permission.guard.ts` et `strategy-errors.ts`, pas
 * inventé. L'ordre des contrôles est celui du serveur — à l'import, le corps, **le rejeu d'abord**,
 * la fiche, sa version ; à la publication, le droit, le corps, la version du document, sa
 * description, le rejeu. La copie est rangée dans le même compte que la bibliothèque (`library`),
 * qui est aussi l'auteur de ce qui est publié ici.
 *
 * ⚠️ Ce qu'il ne fait pas : la limite de 500 documents et le `401` (`failNext`).
 */
export class FakeMarketplaceApi implements Pick<
  MarketplaceApiService,
  'list' | 'importCopy' | 'publish' | 'unpublish'
> {
  listings: PublishedStrategy[] = [];
  /** La dernière version des fiches dépubliées : republier reprend leur identifiant et leur rang. */
  withdrawn: PublishedStrategy[] = [];
  permissions: AccountPermission[] = ['strategy:publish', 'strategy:unpublish'];
  readonly publications: MarketplacePublish[] = [];
  readonly withdrawals: string[] = [];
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

  publish(body: MarketplacePublish): Observable<PublishedStrategy> {
    return defer(() => {
      this.publications.push(body);
      return this.answer(() => this.freeze(body));
    });
  }

  unpublish(publishedId: string): Observable<PublishedStrategy> {
    return defer(() => {
      this.withdrawals.push(publishedId);
      return this.answer(() => this.withdraw(publishedId));
    });
  }

  private freeze(body: MarketplacePublish): Observable<PublishedStrategy> {
    if (!this.permissions.includes('strategy:publish')) return forbidden('strategy:publish');
    const issues = checkMarketplacePublish(body);
    if (issues.length > 0) {
      const message = issues.map((issue) => issue.message).join(' ');
      return refusal(400, { code: 'INVALID_PUBLISH_REQUEST', message, issues });
    }
    const source = this.library.find(body.strategyId);
    if (source === null || source.deletedAt !== null || source.version !== body.version) {
      return refusal(409, {
        code: 'STALE_VERSION',
        message: 'Nothing published.',
        current: source,
      });
    }
    if (!hasPublishableDescription(source)) {
      return refusal(409, {
        code: 'DESCRIPTION_REQUIRED',
        message: `Nothing published: "${source.name}" has no description. Write what it does, then publish it.`,
        strategyId: source.id,
      });
    }
    const ofSource = (listing: PublishedStrategy) => listing.source?.strategyId === source.id;
    const live = this.listings.find(ofSource);
    if (live?.source?.version === body.version) return of(structuredClone(live));

    const latest = live ?? this.withdrawn.find(ofSource);
    const published = publishedStrategy({
      ...(latest ? { publishedId: latest.publishedId } : {}),
      version: (latest?.version ?? 0) + 1,
      name: source.name,
      description: source.description,
      block: source.block,
      schemaVersion: source.schemaVersion,
      source: { strategyId: source.id, version: source.version },
    });
    this.withdrawn = this.withdrawn.filter((listing) => !ofSource(listing));
    this.listings = [published, ...this.listings.filter((listing) => !ofSource(listing))];
    return of(structuredClone(published));
  }

  private withdraw(publishedId: string): Observable<PublishedStrategy> {
    if (!this.permissions.includes('strategy:unpublish')) return forbidden('strategy:unpublish');
    const live = this.listings.find((listing) => listing.publishedId === publishedId);
    if (live) {
      this.listings = this.listings.filter((listing) => listing !== live);
      this.withdrawn.push({ ...live, unpublishedAt: '2026-12-08T10:00:00.000Z' });
    }
    const latest = this.withdrawn.find((listing) => listing.publishedId === publishedId);
    return latest ? of(structuredClone(latest)) : unknownListing(publishedId);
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
    if (!listing) return unknownListing(publishedId);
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

function forbidden(permission: AccountPermission): Observable<never> {
  return refusal(403, {
    code: 'PERMISSION_REQUIRED',
    permission,
    message: `This account does not have the "${permission}" permission.`,
  });
}

function unknownListing(publishedId: string): Observable<never> {
  return refusal(404, {
    code: 'UNKNOWN_PUBLISHED_STRATEGY',
    message: `The marketplace has no strategy published under "${publishedId}".`,
    publishedId,
  });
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
