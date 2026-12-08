import { HttpErrorResponse } from '@angular/common/http';
import type {
  MarketplaceErrorBody,
  PermissionRequiredBody,
  PublishedStrategy,
  StrategyValidationResult,
} from '@syldel/trading-shared-types';
import type { StrategyDocument } from '../models/strategy-document.model';
import type { LibraryEntry } from './library-state.util';
import { libraryFailureOf, sameContent } from './library-sync.util';

/**
 * ============================================================================
 * 📣 PUBLIER ET DÉPUBLIER (étape 5e2c)
 *
 * Le compte publie ce qu'il range, à la version que l'app nomme. Ces règles
 * disent ce que l'app vérifie avant de demander, et ce qu'elle montre après.
 * Elles n'autorisent rien : le compte juge chaque requête.
 * ============================================================================
 */

/** La fiche publiée depuis ce document. `source` n'est rendu qu'à l'auteur. */
export function listingOf(
  strategyId: string,
  listings: readonly PublishedStrategy[],
): PublishedStrategy | undefined {
  return listings.find((listing) => listing.source?.strategyId === strategyId);
}

/** Le document a-t-il changé depuis la version publiée, envoyé au compte ou non ? */
export function changedSince(entry: LibraryEntry, listing: PublishedStrategy): boolean {
  return entry.pending !== 'none' || entry.base !== listing.source?.version;
}

/**
 * Ce qui empêche de publier `document`, tel que l'utilisateur l'a sous les yeux, ou `null`. `entry`
 * est ce que la bibliothèque range **après** une synchronisation : on ne publie que ce qui a été vu,
 * et que le compte tient.
 */
export function publishObstacle(
  document: StrategyDocument,
  entry: LibraryEntry | undefined,
): string | null {
  if (!entry) return 'it was just deleted on another device.';
  if (!sameContent(entry.document, document)) {
    return 'it just changed on another device. Review it first.';
  }
  return entry.base > 0 && entry.pending === 'none'
    ? null
    : 'its last changes are not on your account yet. Sync first.';
}

/** Ce que le bot reproche à la stratégie, ou `null` s'il l'accepte. Une réponse vague est un refus. */
export function botObjection(result: StrategyValidationResult): string | null {
  if (result?.valid === true) return null;
  const [first, ...others] = result?.issues ?? [];
  if (!first) return 'the bot did not accept its rules.';
  const more = others.length > 0 ? ` (and ${others.length} more)` : '';
  return `the bot refuses its rules. ${first.message}${more}`;
}

/** La question avant de publier, une phrase par ligne. */
export function publishQuestion(
  document: StrategyDocument,
  replaced: PublishedStrategy | undefined,
  author: string | undefined,
): string {
  const origin = document.forkedFrom;
  return [
    replaced
      ? `It replaces v${replaced.version} in the marketplace. Copies already imported do not change.`
      : 'Every account will see its rules and its description, and can import it.',
    `It carries your account name${author ? `, ${author}` : ''}.`,
    ...(origin ? [`It comes from “${origin.name}” by ${origin.author}.`] : []),
    'The bot accepts its rules. That says nothing about its results.',
  ].join('\n');
}

export function unpublishQuestion(listing: PublishedStrategy): string {
  return [
    ...(listing.source ? [] : [`It was published by ${listing.author}, not by you.`]),
    'It leaves the marketplace. Copies already imported stay where they are.',
  ].join('\n');
}

/** Pourquoi le compte n'a pas fait ce qu'on lui demandait. */
export type PublishRefusal =
  /** Le compte ne tient plus ce document à cette version. */
  | { kind: 'stale' }
  | { kind: 'forbidden' }
  /** Aucune fiche sous cet identifiant : son auteur a supprimé son compte, par exemple. */
  | { kind: 'gone' }
  | { kind: 'unauthorized' }
  /** `unsure` : la réponse manque ou ne dit rien, et la demande a **peut-être** abouti. */
  | { kind: 'failed'; message: string; unsure: boolean };

export function publishRefusalOf(error: unknown): PublishRefusal {
  const status = error instanceof HttpErrorResponse ? error.status : 0;
  const body = (error instanceof HttpErrorResponse ? error.error : null) as Partial<
    MarketplaceErrorBody | PermissionRequiredBody
  > | null;
  if (status === 403 && body?.code === 'PERMISSION_REQUIRED') return { kind: 'forbidden' };
  if (status === 404 && body?.code === 'UNKNOWN_PUBLISHED_STRATEGY') return { kind: 'gone' };
  // Deux refus dont la phrase du compte dit déjà quoi faire.
  if (
    status === 409 &&
    (body?.code === 'DESCRIPTION_REQUIRED' || body?.code === 'PUBLISH_CONFLICT') &&
    body.message
  ) {
    return { kind: 'failed', message: body.message, unsure: false };
  }

  const failure = libraryFailureOf(error);
  switch (failure.kind) {
    case 'conflict':
      return { kind: 'stale' };
    case 'unauthorized':
      return failure;
    default:
      return { kind: 'failed', message: failure.message, unsure: status === 0 || status >= 500 };
  }
}

/** Un refus, dit à l'utilisateur. `action` : ce qui n'a pas été fait. */
export function describeRefusal(
  refusal: PublishRefusal,
  name: string,
  action: 'published' | 'unpublished',
): string {
  switch (refusal.kind) {
    case 'stale':
      return `“${name}” was not ${action}: it just changed on your account. Review it first.`;
    case 'forbidden':
      return `“${name}” was not ${action}: your account is not allowed to.`;
    case 'gone':
      return `“${name}” is no longer in the marketplace.`;
    case 'unauthorized':
      return `“${name}” was not ${action}: sign in again, then retry.`;
    case 'failed':
      return refusal.unsure
        ? `No confirmation that “${name}” was ${action}. ${refusal.message} You can safely retry.`
        : `“${name}” was not ${action}. ${refusal.message}`;
  }
}
