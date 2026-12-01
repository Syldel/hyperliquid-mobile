import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import type {
  ExchangeSwitch,
  ExchangeSwitchState,
  PairCreate,
  PairDocument,
  PairRecord,
  PairWrite,
} from '@syldel/trading-shared-types';
import { withWalletToken } from '../interceptors/auth.interceptor';
import { ConfigService } from './config.service';

/**
 * Les paires du bot, une par une, sur le compte (`nest-mongo-user`, étape 5a).
 *
 * Chaque écriture porte la version que l'écran a lue : le compte refuse une
 * écriture périmée (`409 STALE_VERSION`) en rendant ce qu'il range, et l'écran
 * montre le conflit au lieu d'écraser. C'est ce qui remplace `PATCH
 * /auth/strategy`, qui réécrivait tout `tradingSettings` d'un bloc depuis la
 * copie chargée — un appareil effaçait sans un mot le réglage fait sur un
 * autre. Le contrat : `exchange-pairs.ts` dans `@syldel/trading-shared-types`.
 *
 * ⚠️ Des écritures, donc des `Observable` qu'on souscrit une fois, jamais un
 * `resource()` : Angular annule un chargement en vol, et une écriture annulée
 * est une paire dont on ignore l'état (`docs/angular.md`).
 */
@Injectable({ providedIn: 'root' })
export class PairsApiService {
  private readonly http = inject(HttpClient);
  private readonly config = inject(ConfigService);

  private get base(): string {
    return this.config.userServiceUrl;
  }

  list() {
    return this.http.get<PairRecord[]>(`${this.base}/pairs`, withWalletToken());
  }

  create(exchange: string, pair: PairDocument) {
    const body: PairCreate = { exchange, pair };
    return this.http.post<PairRecord>(`${this.base}/pairs`, body, withWalletToken());
  }

  replace(id: string, pair: PairDocument, expectedVersion: number) {
    const body: PairWrite = { pair, expectedVersion };
    return this.http.put<PairRecord>(
      `${this.base}/pairs/${encodeURIComponent(id)}`,
      body,
      withWalletToken(),
    );
  }

  remove(id: string, expectedVersion: number) {
    return this.http.delete<void>(`${this.base}/pairs/${encodeURIComponent(id)}`, {
      ...withWalletToken(),
      params: { expectedVersion: String(expectedVersion) },
    });
  }

  setExchangeEnabled(exchange: string, enabled: boolean) {
    const body: ExchangeSwitch = { enabled };
    return this.http.patch<ExchangeSwitchState>(
      `${this.base}/exchanges/${encodeURIComponent(exchange)}`,
      body,
      withWalletToken(),
    );
  }
}
