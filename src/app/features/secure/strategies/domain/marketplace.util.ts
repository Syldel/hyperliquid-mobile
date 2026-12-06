import { HttpErrorResponse } from '@angular/common/http';
import type { MarketplaceErrorBody, PublishedStrategy } from '@syldel/trading-shared-types';
import type { StrategyDocument } from '../models/strategy-document.model';
import { libraryFailureOf } from './library-sync.util';

/**
 * ============================================================================
 * 🏪 LA MARKETPLACE, CÔTÉ IMPORTATEUR (étape 5e2b)
 *
 * Importer, c'est le compte qui copie : l'app nomme la fiche, la version
 * qu'elle montre et l'`id` que prendra la copie. Voir
 * `docs/strategies/strategy-model.md`, « L'import par le compte ».
 * ============================================================================
 */

/** Pourquoi le compte n'a pas rendu de copie. */
export type ImportRefusal =
  /** La fiche a été dépubliée, ou n'existe plus. */
  | { kind: 'gone' }
  /** La fiche a avancé : `version` est celle que la marketplace montre maintenant. */
  | { kind: 'moved'; version: number }
  /** L'`id` choisi est déjà pris — une trace de suppression comprise. Un autre `id` convient. */
  | { kind: 'id-taken' }
  | { kind: 'full'; message: string }
  | { kind: 'unauthorized' }
  /**
   * `unsure` : la réponse manque ou ne dit rien (réseau, `5xx`), et la copie a **peut-être** été
   * rangée. Renvoyer alors la requête sous le même `id`, jamais sous un autre.
   */
  | { kind: 'failed'; message: string; unsure: boolean };

export function importRefusalOf(error: unknown): ImportRefusal {
  const status = error instanceof HttpErrorResponse ? error.status : 0;
  const body = (
    error instanceof HttpErrorResponse ? error.error : null
  ) as Partial<MarketplaceErrorBody> | null;
  if (status === 404 && body?.code === 'UNKNOWN_PUBLISHED_STRATEGY') return { kind: 'gone' };
  if (status === 409 && body?.code === 'STALE_PUBLISHED_VERSION' && body.current) {
    return { kind: 'moved', version: body.current.version };
  }

  const failure = libraryFailureOf(error);
  switch (failure.kind) {
    case 'conflict':
      return { kind: 'id-taken' };
    case 'full':
      return failure;
    case 'unauthorized':
      return failure;
    case 'rejected':
      return { kind: 'failed', message: failure.message, unsure: false };
    case 'failed':
      return { ...failure, unsure: status === 0 || status >= 500 };
  }
}

/** Ce qu'un import a donné. */
export type ImportOutcome =
  /** Sur le compte, et arrivée dans la bibliothèque de cet appareil. */
  | { kind: 'imported' }
  /** Sur le compte, mais pas encore ici. `joined` : cet appareil a-t-il rejoint le compte ? */
  | { kind: 'on-account-only'; joined: boolean }
  | Exclude<ImportRefusal, { kind: 'id-taken' }>;

export function describeImport(
  outcome: ImportOutcome,
  listing: Pick<PublishedStrategy, 'name' | 'version'>,
): { message: string; color: 'success' | 'warning' | 'danger' } {
  const name = `“${listing.name}”`;
  switch (outcome.kind) {
    case 'imported':
      return {
        message: `${name} v${listing.version} is in your library. Backtest it before using it.`,
        color: 'success',
      };
    case 'on-account-only':
      return {
        message: outcome.joined
          ? `${name} is on your account. It will arrive here at the next sync.`
          : `${name} is on your account, but this device has not joined it yet: tap Review in My strategies.`,
        color: 'warning',
      };
    case 'gone':
      return { message: `Not imported: ${name} is no longer published.`, color: 'warning' };
    case 'moved':
      return {
        message: `Not imported: ${name} is now at v${outcome.version}. Review it, then import it.`,
        color: 'warning',
      };
    case 'full':
      return { message: `Not imported. ${outcome.message}`, color: 'danger' };
    case 'unauthorized':
      return { message: 'Not imported: sign in again, then retry.', color: 'danger' };
    case 'failed':
      return {
        message: outcome.unsure
          ? `No confirmation that ${name} was imported: ${outcome.message} Tap Import again, it cannot make a second copy.`
          : `Not imported. ${outcome.message}`,
        color: 'danger',
      };
  }
}

/** Les copies de cette fiche dans la bibliothèque, modifiées depuis comprises. */
export function copiesOf(
  listing: Pick<PublishedStrategy, 'publishedId'>,
  documents: readonly StrategyDocument[],
): StrategyDocument[] {
  return documents.filter((document) => document.forkedFrom?.publishedId === listing.publishedId);
}

/** Ce que cette fiche est déjà pour l'utilisateur, en une ligne, ou `null`. */
export function listingMark(
  listing: PublishedStrategy,
  documents: readonly StrategyDocument[],
): string | null {
  const versions = copiedVersions(listing, documents);
  const marks = [
    ...(listing.source ? ['Published by you'] : []),
    ...(versions.length > 0 ? [`In your library: ${versions.join(', ')}`] : []),
  ];
  return marks.length > 0 ? marks.join(' · ') : null;
}

/** La question à poser avant d'importer ce que l'utilisateur a déjà, ou `null` s'il ne l'a pas. */
export function importAgainQuestion(
  listing: PublishedStrategy,
  documents: readonly StrategyDocument[],
): string | null {
  const versions = copiedVersions(listing, documents);
  if (versions.length > 0) {
    return `Your library already has a copy of ${versions.join(' and ')}. Import v${listing.version} as another strategy? Your copy is not changed.`;
  }
  if (listing.source && documents.some((document) => document.id === listing.source?.strategyId)) {
    return 'You published this strategy from your library. Import a separate copy of it?';
  }
  return null;
}

function copiedVersions(
  listing: Pick<PublishedStrategy, 'publishedId'>,
  documents: readonly StrategyDocument[],
): string[] {
  const versions = copiesOf(listing, documents).map((copy) => copy.forkedFrom!.version);
  return [...new Set(versions)].sort((a, b) => a - b).map((version) => `v${version}`);
}
