import type { DistanceUnit, LatentOrderEntry, PriceAnchor } from '@syldel/trading-shared-types';

/**
 * ============================================================================
 * 📥 CE QUE L'ÉDITEUR DE LATENTS ÉDITE, ET CE QU'IL TRANSPORTE
 *
 * Étape 4c du modèle de stratégie (`docs/strategies/strategy-model.md`) : un
 * latent s'édite par son ancre, sa distance, sa taille et son interrupteur. Le
 * reste voyage sans champ à l'écran, comme pour les protections
 * (`protective-entry-form.util.ts`) — l'ouvrir puis l'enregistrer ne doit rien
 * en effacer :
 *
 * - `condition` — le bot l'évalue avant de poser l'ordre (la couche latente de
 *   `hl-protection.service.ts`) et le backtest la rejoue (`conditionReader`).
 *   Lu le 2026-11-26. Ce qui manque pour l'éditer est l'écran, et la perdre
 *   rendrait inconditionnel un ordre qui ne l'était pas ;
 * - `orderType` — seul `limit` peut ouvrir une position, et le bot refuse le
 *   reste (`UNSUPPORTED_LATENT_ORDER_TYPE`). Un latent à déclencheur garde donc
 *   son type : le réécrire en `limit` changerait en silence ce qu'il fait, alors
 *   que le refus du bot le dit à l'enregistrement ;
 * - un champ d'un build plus récent, que ce build ne connaît pas.
 * ============================================================================
 */

/** Tout ce qu'un latent porte en plus des champs affichés. Dérivé, pas recopié. */
export type CarriedLatentFields = Omit<LatentOrderEntry, 'anchor' | 'distance' | 'sizePercent'>;

/** Une ligne du formulaire d'un latent. */
export interface LatentEntryFormValue {
  /** Où le prix se calcule. Éditée par `AnchorEditorModalComponent`, en contexte `latent`. */
  anchor: PriceAnchor;
  /** Servie par `/exchanges/meta` (`distanceUnits`), comme pour les protections. */
  distanceUnit: DistanceUnit;
  /** `number | string` : un `ion-input type="number"` rend une chaîne dès la saisie. */
  distanceValue: number | string;
  /** La part du capital alloué à la paire, dans ]0, 100] (types partagés 0.39.0). */
  sizePercent: number | string;
  /** Absent vaut actif, pour le bot comme ici. */
  enabled: boolean;
  carried: CarriedLatentFields;
}

/**
 * L'ancre d'un latent neuf : le marché. `ENTRY` n'a pas de sens pour un ordre qui n'a pas encore
 * de position, et le bot ne l'offre pas dans ce contexte (`anchorSources`, `allowedContexts`).
 */
export const DEFAULT_LATENT_ANCHOR: PriceAnchor = { source: 'MARKET' };
export const DEFAULT_LATENT_DISTANCE_UNIT: DistanceUnit = 'ATR';
export const DEFAULT_LATENT_DISTANCE_VALUE = 1;

/** Éclate un latent rangé en une ligne de formulaire. Un latent neuf est un ordre limite. */
export function toLatentEntryForm(entry?: Partial<LatentOrderEntry>): LatentEntryFormValue {
  const { anchor, distance, sizePercent, ...rest } = entry ?? {};
  return {
    anchor: anchor ?? DEFAULT_LATENT_ANCHOR,
    distanceUnit: distance?.unit ?? DEFAULT_LATENT_DISTANCE_UNIT,
    distanceValue: distance?.value ?? DEFAULT_LATENT_DISTANCE_VALUE,
    // Une taille absente reste absente à l'écran : le bot la lisait comme 100 %, la validation
    // la refuse depuis 0.39.0, et la remplir ici l'aurait inventée.
    sizePercent: sizePercent ?? '',
    enabled: entry?.enabled !== false,
    // ⚠️ Un latent rangé **sans** type reçoit `limit`. Le type est requis, et le bot refusait un
    // latent sans type (`UNSUPPORTED_LATENT_ORDER_TYPE`, puisque `undefined !== 'limit'`) : il
    // n'a jamais rien posé. `limit` est le seul type qui puisse ouvrir une position, et aucun écran
    // n'en écrit sans type. Un type présent, lui, est gardé tel quel.
    carried: { orderType: 'limit', ...rest },
  };
}

/** Reconstruit un latent complet, sans assertion de type. */
export function toLatentEntry(value: LatentEntryFormValue): LatentOrderEntry {
  const { enabled: storedFlag, ...carried } = value.carried;
  return {
    ...carried,
    anchor: value.anchor,
    distance: { unit: value.distanceUnit, value: Number(value.distanceValue) },
    sizePercent: Number(value.sizePercent),
    // Même règle que pour une protection : éteint, il porte `false` ; actif, il garde le drapeau
    // qu'il avait, et n'en reçoit pas s'il n'en avait pas.
    ...(value.enabled ? (storedFlag === undefined ? {} : { enabled: true }) : { enabled: false }),
  };
}

/**
 * La part de l'allocation que les latents **actifs** d'un côté engagent ensemble. Un latent éteint
 * n'est pas posé : il ne compte pas (`LATENT_SIZE_OVER_ALLOCATION`, types partagés 0.39.0).
 */
export function activeLatentShare(values: readonly LatentEntryFormValue[]): number {
  return values
    .filter((value) => value.enabled)
    .reduce((sum, value) => sum + (Number(value.sizePercent) || 0), 0);
}
