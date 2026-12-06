import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import type {
  MarketplaceImport,
  PublishedStrategy,
  StrategyLibraryRecord,
} from '@syldel/trading-shared-types';
import { withWalletToken } from '../interceptors/auth.interceptor';
import { ConfigService } from './config.service';

/**
 * La marketplace du compte (`nest-mongo-user`, étape 5e), lue par tout compte connecté. Publier et
 * dépublier viendront avec 5e2c. Le contrat : `strategy-marketplace.ts` dans
 * `@syldel/trading-shared-types`.
 *
 * ⚠️ Un import écrit : souscrit une fois, jamais dans un `resource()` (`docs/angular.md`).
 */
@Injectable({ providedIn: 'root' })
export class MarketplaceApiService {
  private readonly http = inject(HttpClient);
  private readonly config = inject(ConfigService);

  private get base(): string {
    return `${this.config.userServiceUrl}/marketplace`;
  }

  /** La dernière version de chaque fiche publiée, la plus récente d'abord. */
  list() {
    return this.http.get<PublishedStrategy[]>(this.base, withWalletToken());
  }

  /** Le compte range la copie lui-même, sous l'`id` donné : le renvoyer ne fait pas de doublon. */
  importCopy(publishedId: string, body: MarketplaceImport) {
    return this.http.post<StrategyLibraryRecord>(
      `${this.base}/${encodeURIComponent(publishedId)}/import`,
      body,
      withWalletToken(),
    );
  }
}
