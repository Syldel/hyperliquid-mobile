import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import {
  CANDLE_INTERVAL_MINUTES,
  CandleInterval,
  CandleSnapshot,
  CandleSnapshotRequest,
} from '@syldel/hl-shared-types';
import { Observable, of } from 'rxjs';
import { map, switchMap } from 'rxjs/operators';
import { ConfigService } from './config.service';
import { HyperliquidMarketService } from './hyperliquid-market.service';

interface CacheEntry {
  data: CandleSnapshot[];
  /** Heure de **réception** de la réponse, sur l'horloge du téléphone. */
  fetchedAt: number;
}

/** Des bougies, et l'heure à laquelle elles ont été reçues d'Hyperliquid. */
export interface TimedCandles {
  candles: CandleSnapshot[];
  readAt: number;
}

/** TTL cache par interval = (durée de la bougie) / 4, plancher à 15s. Derived from
 * CANDLE_INTERVAL_MINUTES (hl-shared-types) — single source of truth, mirrors the
 * same computation used on the Nest side, no local duplicate of the raw ms table. */
const CACHE_TTL: Record<CandleInterval, number> = Object.fromEntries(
  Object.entries(CANDLE_INTERVAL_MINUTES).map(([interval, minutes]) => {
    const intervalMs = minutes * 60 * 1000;
    return [interval, Math.max(intervalMs / 4, 15_000)];
  }),
) as Record<CandleInterval, number>;

@Injectable({ providedIn: 'root' })
export class HyperliquidCandleService {
  private readonly config = inject(ConfigService);
  private readonly http = inject(HttpClient);
  private readonly market = inject(HyperliquidMarketService);

  private readonly cache = new Map<string, CacheEntry>();

  // ── HTTP ───────────────────────────────────────────────────────────────────

  private post<T>(body: object): Observable<T> {
    return this.http.post<T>(`${this.config.hyperliquidPublicUrl}/info`, body);
  }

  // ── Public API ─────────────────────────────────────────────────────────────

  /**
   * Les bougies d'une fenêtre, servies depuis le cache tant qu'elles ont moins de `CACHE_TTL`.
   *
   * `fresh` saute la **lecture** du cache, pas son écriture : la réponse neuve remplace l'entrée, et le
   * prochain appel ordinaire la sert. Sans cette écriture, un changement d'intervalle aller-retour juste
   * après un rafraîchissement forcé ramenait le chart aux bougies d'avant.
   */
  getCandles(
    req: CandleSnapshotRequest,
    options: { fresh?: boolean } = {},
  ): Observable<CandleSnapshot[]> {
    return this.getCandlesWithTime(req, options).pipe(map(({ candles }) => candles));
  }

  /**
   * `getCandles`, avec l'heure à laquelle ces bougies ont été reçues — qu'elles sortent du cache ou d'une
   * lecture neuve. Le chart l'affiche, derrière une horloge (« 21:45:12 ») : servir le cache est un compromis accepté,
   * le cacher ne l'est pas.
   *
   * `req.coin` est le nom que l'app affiche ; la requête part sous le **nom de protocole**. Pour une paire
   * spot les deux diffèrent, et l'API n'accepte que le second : mesuré le 2026-12-22, `candleSnapshot` rend
   * `500` pour `HYPE/USDC` et les bougies pour `@107` (`PURR/USDC` est la seule paire qui garde son nom).
   * La conversion vit ici, une fois pour tous les appelants, et ne coûte rien à un perp : son nom est rendu
   * tel quel, sans requête.
   *
   * Le cache reste rangé sous le nom **demandé** : une bougie en cache se sert sans relire `spotMeta`, et
   * `invalidate` prend le nom que l'appelant connaît.
   */
  getCandlesWithTime(
    req: CandleSnapshotRequest,
    options: { fresh?: boolean } = {},
  ): Observable<TimedCandles> {
    const endTime = req.endTime ?? Date.now();
    const startTime = req.startTime ?? 0;
    const ttl = CACHE_TTL[req.interval] ?? 15_000;
    const roundedEnd = Math.floor(endTime / ttl) * ttl;
    const roundedStart = Math.floor(startTime / ttl) * ttl;
    const key = `${req.coin}:${req.interval}:${roundedStart}:${roundedEnd}`;
    const entry = this.cache.get(key);
    const now = Date.now();

    if (!options.fresh && entry && now - entry.fetchedAt < ttl) {
      return of({ candles: entry.data, readAt: entry.fetchedAt });
    }

    return this.market.resolveToProtocolName(req.coin).pipe(
      switchMap((coin) =>
        this.post<CandleSnapshot[]>({ type: 'candleSnapshot', req: { ...req, coin } }),
      ),
      map((data) => {
        // L'heure de réception, et non celle de l'envoi (`now`) comme jusqu'au 2026-11-15 : c'est elle
        // qui s'affiche. L'écart, la durée de l'appel, ne change rien au TTL.
        const fetchedAt = Date.now();
        this.cache.set(key, { data, fetchedAt });
        return { candles: data, readAt: fetchedAt };
      }),
    );
  }

  getRecentCandles(
    coin: string,
    interval: CandleSnapshotRequest['interval'],
    count = 60,
  ): Observable<CandleSnapshot[]> {
    const endTime = Date.now();
    const startTime = endTime - count * this.intervalToMs(interval);
    return this.getCandles({ coin, interval, startTime, endTime });
  }

  // ── Cache management ───────────────────────────────────────────────────────

  /** Invalide le cache pour un coin (et optionnellement un interval précis). */
  invalidate(coin: string, interval?: string): void {
    if (interval) {
      for (const key of this.cache.keys()) {
        if (key.startsWith(`${coin}:${interval}:`)) this.cache.delete(key);
      }
      return;
    }
    for (const key of this.cache.keys()) {
      if (key.startsWith(`${coin}:`)) this.cache.delete(key);
    }
  }

  invalidateAll(): void {
    this.cache.clear();
  }

  // ── Utils ──────────────────────────────────────────────────────────────────

  intervalToMs(interval: CandleInterval): number {
    return (CANDLE_INTERVAL_MINUTES[interval] ?? 60) * 60 * 1000;
  }
}
