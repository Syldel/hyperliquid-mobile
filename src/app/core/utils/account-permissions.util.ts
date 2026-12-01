import type { AccountPermission, AccountProfile } from '@syldel/trading-shared-types';

/**
 * ============================================================================
 * 🔑 CE QUE LE COMPTE PEUT FAIRE (étape 5d)
 *
 * `/auth/me` rend les droits que les rôles du compte lui donnent, jamais les
 * rôles (`hyperliquid-mobile/docs/strategies/strategy-model.md`, « Publier :
 * un rôle et des droits »). Ils servent à **n'offrir un geste qu'à bon
 * escient** — « Publish » à l'étape 5e. Ils n'autorisent rien : la route qui
 * exige un droit le relit en base, et son `403 PERMISSION_REQUIRED` fait foi.
 * ============================================================================
 */

/**
 * Le compte a-t-il ce droit ? Refusé par défaut :
 *
 * - pas de compte lu (non connecté, `/auth/me` en erreur) : non ;
 * - pas de `permissions` du tout : un service plus ancien que l'étape 5d, qui
 *   n'en accorde aucun — non, plutôt qu'une exception qui casserait l'écran ;
 * - un droit que ce build ne connaît pas, venu d'un service plus récent, est
 *   simplement ignoré : on ne demande que des droits nommés par le contrat.
 */
export function hasPermission(
  profile: Pick<AccountProfile, 'permissions'> | null | undefined,
  permission: AccountPermission,
): boolean {
  const granted: unknown = profile?.permissions;
  return Array.isArray(granted) && granted.includes(permission);
}
