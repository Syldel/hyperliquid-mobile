import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import type {
  StrategyLibraryDocument,
  StrategyLibraryRecord,
  StrategyLibraryWrite,
} from '@syldel/trading-shared-types';
import { withWalletToken } from '../interceptors/auth.interceptor';
import { ConfigService } from './config.service';

/**
 * La bibliothèque des stratégies sur le compte (`nest-mongo-user`, module `strategies`, étape 5b).
 *
 * Trois routes, toutes sous le jeton du wallet ; le propriétaire est celui du jeton. Chaque
 * écriture porte la version sur laquelle elle repose, et le compte refuse une écriture périmée
 * (`409 STALE_VERSION`) en rendant ce qu'il range. Les règles qui en découlent, et la
 * synchronisation elle-même, sont dans `StrategyLibrarySyncService`. Le contrat :
 * `strategy-library.ts` dans `@syldel/trading-shared-types`.
 *
 * ⚠️ Des écritures, donc des `Observable` qu'on souscrit une fois, jamais un `resource()` :
 * Angular annule un chargement en vol, et une écriture annulée est un document dont on ignore
 * l'état (`docs/angular.md`).
 */
@Injectable({ providedIn: 'root' })
export class StrategyLibraryApiService {
  private readonly http = inject(HttpClient);
  private readonly config = inject(ConfigService);

  private get base(): string {
    return this.config.userServiceUrl;
  }

  /** Tous les documents du compte, traces de suppression comprises. */
  list() {
    return this.http.get<StrategyLibraryRecord[]>(`${this.base}/strategies`, withWalletToken());
  }

  /** Crée (`expectedVersion` 0) ou remplace un document ; une écriture sur une trace la fait revivre. */
  write(document: StrategyLibraryDocument, expectedVersion: number) {
    const body: StrategyLibraryWrite = { document, expectedVersion };
    return this.http.put<StrategyLibraryRecord>(
      `${this.base}/strategies/${encodeURIComponent(document.id)}`,
      body,
      withWalletToken(),
    );
  }

  /** Marque le document supprimé ; la réponse est sa trace. */
  remove(id: string, expectedVersion: number) {
    return this.http.delete<StrategyLibraryRecord>(
      `${this.base}/strategies/${encodeURIComponent(id)}`,
      { ...withWalletToken(), params: { expectedVersion: String(expectedVersion) } },
    );
  }
}
