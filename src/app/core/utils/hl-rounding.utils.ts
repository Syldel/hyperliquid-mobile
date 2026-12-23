import { snapPrice, TickAndLotError } from '@syldel/hl-shared-types';

/**
 * Arrondit une taille selon szDecimals de l'asset.
 * sz est arrondi à szDecimals décimales.
 */
export function roundSize(sz: number, szDecimals: number): string {
  return sz.toFixed(szDecimals);
}

/**
 * Un prix posé sur la grille d'Hyperliquid, **au plus proche**, par la règle que le gateway et le bot
 * appliquent aussi (`snapPrice`, types partagés). Le gateway **tronque** ce qu'il reçoit et ne le dit pas : ce
 * qui part d'ici est donc déjà sur la grille, et il n'a plus rien à retirer.
 *
 * Jusqu'au 2026-12-23 l'app avait sa propre copie de cette règle, qui s'en écartait. Elle arrondissait deux
 * fois (0,687347339 rendait 0.6874 au lieu de 0.6873), ramenait un BTC à 123456,7 à 123460 alors qu'un prix
 * entier est toujours permis, et rendait 0 pour un prix sous le plus petit pas.
 *
 * `''` quand il n'y a pas de prix : illisible, nul, négatif, ou sous le plus petit pas. Une saisie se passe **en
 * texte** : `parseFloat` en garderait le début et tairait le reste.
 */
export function roundPrice(px: string | number, szDecimals: number, isSpot: boolean): string {
  try {
    const price = snapPrice(px, szDecimals, isSpot ? 'spot' : 'perp', 'nearest');
    return Number(price) > 0 ? price : '';
  } catch (error) {
    if (error instanceof TickAndLotError) return '';
    throw error;
  }
}
