import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import type { AccountProfile } from '@syldel/trading-shared-types';
import { withWalletToken } from '../interceptors/auth.interceptor';
import { ConfigService } from './config.service';

/**
 * Le compte, tel que `/auth/me` le rend : les paires y restent assemblées dans
 * `tradingSettings`, pour les écrans qui les lisent. Elles s'écrivent une par
 * une par `PairsApiService` depuis l'étape 5a (2026-12-01) ; `PATCH
 * /auth/strategy`, qui réécrivait tout le bloc, répond désormais `410`.
 *
 * Et ses droits depuis l'étape 5d (`AccountProfile`, trading-shared-types
 * 0.44.0), à lire par `hasPermission` : ils disent quel geste offrir, jamais
 * ce que le serveur acceptera — la route qui exige un droit le relit.
 */
@Injectable({ providedIn: 'root' })
export class UserService {
  private readonly http = inject(HttpClient);
  private readonly config = inject(ConfigService);

  getMe() {
    return this.http.get<AccountProfile>(
      `${this.config.userServiceUrl}/auth/me`,
      withWalletToken(),
    );
  }
}
