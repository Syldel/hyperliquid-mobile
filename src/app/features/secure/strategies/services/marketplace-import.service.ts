import { inject, Injectable } from '@angular/core';
import { AuthService } from '@auth/auth.service';
import { MarketplaceApiService } from '@services/marketplace-api.service';
import type { PublishedStrategy } from '@syldel/trading-shared-types';
import { firstValueFrom } from 'rxjs';
import {
  importRefusalOf,
  type ImportOutcome,
  type ImportRefusal,
} from '../domain/marketplace.util';
import { StrategyLibrarySyncService } from './strategy-library-sync.service';
import { generateStrategyId, StrategyLibraryService } from './strategy-library.service';

/**
 * Importe une stratégie de la marketplace (étape 5e2b).
 *
 * Le compte range la copie ; elle arrive ici par un passage de synchronisation, comme celle d'un
 * autre appareil — jamais écrite à la main dans la bibliothèque locale, qui a déjà ses règles.
 *
 * **Une réponse perdue ne fait pas deux copies.** L'`id` de la copie est la clé d'idempotence du
 * compte : tant qu'un import n'a pas de réponse sûre, le même `id` resert à la tentative suivante.
 */
@Injectable({ providedIn: 'root' })
export class MarketplaceImportService {
  private readonly api = inject(MarketplaceApiService);
  private readonly auth = inject(AuthService);
  private readonly library = inject(StrategyLibraryService);
  private readonly sync = inject(StrategyLibrarySyncService);

  /** L'`id` des imports sans réponse sûre, par wallet, fiche et version. */
  private readonly unconfirmed = new Map<string, string>();

  /** Ne lève jamais : un échec est une issue, que l'appelant montre. */
  async importCopy(
    listing: Pick<PublishedStrategy, 'publishedId' | 'version'>,
  ): Promise<ImportOutcome> {
    const key = [this.auth.currentAddress(), listing.publishedId, listing.version].join('|');
    const kept = this.unconfirmed.get(key);
    // Déjà arrivée ici, la copie sans réponse est confirmée : cet import en demande une autre.
    let id = kept !== undefined && !this.library.getById(kept) ? kept : generateStrategyId();

    let refusal = await this.request(listing, id);
    if (refusal?.kind === 'id-taken') {
      // Une copie arrivée sans réponse, puis supprimée : sa trace tient l'`id`.
      id = generateStrategyId();
      refusal = await this.request(listing, id);
    }

    const unsure = refusal?.kind === 'failed' && refusal.unsure;
    if (unsure) this.unconfirmed.set(key, id);
    else this.unconfirmed.delete(key);

    if (refusal !== null && !unsure) {
      return refusal.kind === 'id-taken'
        ? { kind: 'failed', message: 'The account refused two new ids in a row.', unsure: false }
        : refusal;
    }

    // Sans réponse sûre aussi : le passage dit si la copie a été rangée.
    await this.sync.sync();
    if (this.library.getById(id)) return { kind: 'imported' };
    if (refusal !== null && refusal.kind !== 'id-taken') return refusal;
    return { kind: 'on-account-only', joined: this.library.library()?.account != null };
  }

  private async request(
    listing: Pick<PublishedStrategy, 'publishedId' | 'version'>,
    id: string,
  ): Promise<ImportRefusal | null> {
    try {
      await firstValueFrom(
        this.api.importCopy(listing.publishedId, { id, version: listing.version }),
      );
      return null;
    } catch (error) {
      const refusal = importRefusalOf(error);
      if (refusal.kind === 'failed') console.error('[MarketplaceImport] import failed', error);
      return refusal;
    }
  }
}
