import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import type {
  MarketplaceImport,
  MarketplacePublish,
  PublishedStrategy,
  StrategyLibraryRecord,
} from '@syldel/trading-shared-types';
import { withWalletToken } from '../interceptors/auth.interceptor';
import { ConfigService } from './config.service';

/**
 * La marketplace du compte (`nest-mongo-user`, étape 5e), lue par tout compte connecté ; publier et
 * dépublier exigent un droit, que le compte relit à chaque requête. Le contrat :
 * `strategy-marketplace.ts` dans `@syldel/trading-shared-types`.
 *
 * ⚠️ Tout sauf `list` écrit : souscrit une fois, jamais dans un `resource()` (`docs/angular.md`).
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

  /** Publie ce que le compte range à cette version. Renvoyée, la requête rend la même version. */
  publish(body: MarketplacePublish) {
    return this.http.post<PublishedStrategy>(this.base, body, withWalletToken());
  }

  /** Retire la fiche sans rien effacer. Renvoyée, la requête rend la même réponse. */
  unpublish(publishedId: string) {
    return this.http.delete<PublishedStrategy>(
      `${this.base}/${encodeURIComponent(publishedId)}`,
      withWalletToken(),
    );
  }
}
