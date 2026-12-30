/**
 * Ce que les ordres d'une liste — les latents d'un côté, ou ses protections d'un type — prennent ensemble, en pour cent,
 * séparés selon qu'une condition les commande ou non.
 *
 * Seul `always` se borne à 100 %. Deux ordres de 100 % à conditions contraires ne sont jamais posés ensemble : les
 * additionner refusait d'enregistrer une stratégie que le bot accepte (2026-12-28 pour les protections, 2026-12-30 pour les
 * latents). Rien ici ne sait si deux conditions peuvent être vraies ensemble : c'est donc un avertissement, pas un refus.
 * Quand elles le sont, le bot sert les ordres dans l'ordre de la liste, jusqu'à 100 % : `latent-share.ts` pour les latents,
 * `protective-plan.ts` pour les protections.
 */
export interface OrderEntryShares {
  /** Les ordres sans condition : toujours posés, tous ensemble. */
  always: number;
  /** Ceux qu'une condition commande : peut-être jamais posés ensemble. */
  conditional: number;
}

/** Une ligne de l'un ou l'autre formulaire. `carried` porte la condition, que l'écran ne sait pas encore éditer. */
interface OrderEntryRow {
  /** `number | string` : un `ion-input type="number"` rend une chaîne dès la saisie. */
  sizePercent: number | string;
  enabled: boolean;
  carried: { condition?: unknown };
}

/** Une condition commande cet ordre : le bot ne le pose que quand elle est vraie. `null` vaut une absence, comme chez lui. */
export function hasCondition(row: Pick<OrderEntryRow, 'carried'>): boolean {
  return !!row.carried.condition;
}

/** Un ordre éteint ne compte pas : le bot ne le pose pas, et le compter interdirait de garder un jeu de réserve éteint. */
export function orderEntryShares(rows: readonly OrderEntryRow[]): OrderEntryShares {
  const shares: OrderEntryShares = { always: 0, conditional: 0 };
  for (const row of rows) {
    if (!row.enabled) continue;
    shares[hasCondition(row) ? 'conditional' : 'always'] += Number(row.sizePercent) || 0;
  }
  return shares;
}
