import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { ConfigService } from '@services/config.service';
import { CHART_LAYOUTS_ROUTE, type ChartLayoutWrite } from '@syldel/trading-shared-types';
import { withWalletToken } from '../../../../core/interceptors/auth.interceptor';
import type { WatchlistItem, WatchlistLayout } from '../models/watchlist-item.model';
import type { ChartRecord } from '../utils/chart-sync.util';

/**
 * Les charts de la watchlist sur le compte (`nest-mongo-user`, module `charts`, étape 4b).
 *
 * Trois routes, toutes sous le jeton du wallet ; le propriétaire est celui du jeton. **La paire
 * voyage dans la requête** (`?coin=`), jamais dans le chemin : une paire spot porte un `/`
 * (`HYPE/USDC`). Angular l'échappe en y laissant `/` et `:`, que la RFC 3986 permet dans une
 * requête, et le compte lit la même paire échappée ou non (éprouvé par son e2e). Le contrat :
 * `chart-layout.ts` dans `@syldel/trading-shared-types`.
 *
 * La liste se relit toujours entière : le navigateur la revalide de lui-même par l'ETag, et prend
 * un `304` quand rien n'a bougé (`docs/watchlist/account-sync.md`, « La lecture conditionnelle : au
 * navigateur »).
 *
 * ⚠️ Des écritures, donc des `Observable` qu'on souscrit une fois, jamais un `resource()` :
 * Angular annule un chargement en vol, et une écriture annulée est un chart dont on ignore l'état
 * (`docs/angular.md`).
 */
@Injectable({ providedIn: 'root' })
export class ChartLayoutApiService {
  private readonly http = inject(HttpClient);
  private readonly config = inject(ConfigService);

  private get url(): string {
    return `${this.config.userServiceUrl}${CHART_LAYOUTS_ROUTE}`;
  }

  /** Tous les charts du compte, traces de suppression comprises. */
  list() {
    return this.http.get<ChartRecord[]>(this.url, withWalletToken());
  }

  /** Crée (`expectedVersion` 0) ou remplace un chart ; une écriture sur une trace la fait revivre. */
  write(document: WatchlistItem, expectedVersion: number) {
    const body: ChartLayoutWrite<WatchlistLayout> = { document, expectedVersion };
    return this.http.put<ChartRecord>(this.url, body, {
      ...withWalletToken(),
      params: { coin: document.coin },
    });
  }

  /** Marque le chart supprimé ; la réponse est sa trace. */
  remove(coin: string, expectedVersion: number) {
    return this.http.delete<ChartRecord>(this.url, {
      ...withWalletToken(),
      params: { coin, expectedVersion: String(expectedVersion) },
    });
  }
}
