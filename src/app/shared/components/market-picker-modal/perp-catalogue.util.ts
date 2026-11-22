import { hlPerpDexOf, type HLPerpMarketInfo, type HLPerpMeta } from '@syldel/hl-shared-types';

/**
 * ============================================================================
 * 🗂️ CE QUE LE SÉLECTEUR DE MARCHÉ PROPOSE EN PERP ET EN HIP-3
 *
 * Relevé le 2026-11-22 : l'onglet HIP-3 de « Select a pair » proposait **dix**
 * dex, et six d'entre eux n'avaient plus un seul marché vivant — `flx` 0/16,
 * `vntl` 0/15, `hyna` 0/25, `km` 0/23, `abcd` 0/1, `cash` 0/17. Un onglet qui
 * n'ouvre que sur des lignes grisées « delisted » ne permet de rien choisir :
 * il fait chercher l'utilisateur au mauvais endroit.
 *
 * La cause est la source. Le composant tirait la liste des dex de `perpDexs`,
 * qui est un **registre de déploiements** et continue de servir les dex éteints
 * (voir `pair-market-status.util.ts`, constat du 2026-09-30). Il ne retirait que
 * ceux dont `assetToStreamingOiCap` était vide — `abcd` seul ce jour-là. Et il
 * listait les marchés d'un dex depuis ce même `assetToStreamingOiCap`, une table
 * de plafonds d'open interest, pas un catalogue : `mkts` y avait 5 noms quand
 * son univers en compte 24.
 *
 * Le seul signal de vie publié est `universe[].isDelisted` de `meta`. D'où la
 * règle : **un dex se propose s'il garde au moins un marché non délisté**, et
 * ses marchés se lisent dans son univers.
 *
 * Pour ne pas payer une requête `meta` par dex (dix, poids 20 chacune), on lit
 * `allPerpMetas` : **une** requête, poids 20, qui rend l'univers de tous les dex
 * perp, principal compris.
 *
 * ⚠️ La doc de `allPerpMetas` (page « Perpetuals », lue en brut le 2026-11-22)
 * montre chaque entrée comme une paire `[meta, assetCtxs]`, à la façon de
 * `metaAndAssetCtxs`. Le réseau, lui, rend **la meta seule** : 11 entrées,
 * chacune `{universe, marginTables, collateralToken}`, mesuré le même jour.
 * C'est la forme mesurée qui est codée, et `perpUniversesByDex` refuse
 * bruyamment toute entrée sans `universe` plutôt que d'en déduire un dex vide.
 *
 * ⚠️ Les entrées ne portent pas le nom de leur dex. On le lit dans les noms de
 * marchés (`xyz:AAPL` → `xyz`, `BTC` → dex principal), par `hlPerpDexOf` — la
 * règle « always » de la doc « Asset IDs ». On ne se fie **pas** à la position :
 * elle coïncide avec `perpDexs` au relevé, mais rien ne l'écrit. Une entrée dont
 * les marchés relèvent de deux dex contredirait cette règle, et fait échouer le
 * chargement plutôt que d'attribuer une série au hasard.
 *
 * Ce filtre vaut pour **choisir** un marché, pas pour en consulter un déjà
 * pris : le filtre de dex de Perp Summary et d'Open Orders (`dex-selector`)
 * garde tous les dex du registre, parce que masquer un dex là où une position
 * ou un ordre pourrait encore vivre cacherait une donnée.
 * ============================================================================
 */

/** Univers perp par dex, `''` = dex principal. */
export type PerpUniverses = ReadonlyMap<string, readonly HLPerpMarketInfo[]>;

export interface PickerMarket {
  readonly name: string;
  readonly isDelisted: boolean;
}

/**
 * Range la réponse `allPerpMetas` par dex.
 *
 * Une entrée à l'univers vide est ignorée : sans nom de marché, rien ne dit de
 * quel dex elle relève — et elle n'aurait de toute façon rien à proposer.
 *
 * @throws si une entrée n'a pas d'univers, mêle deux dex, porte un nom qui
 * n'est pas un perp, ou si deux entrées revendiquent le même dex.
 */
export function perpUniversesByDex(metas: readonly HLPerpMeta[]): PerpUniverses {
  if (!Array.isArray(metas)) {
    throw new Error('allPerpMetas: expected an array of perp metas');
  }

  const byDex = new Map<string, readonly HLPerpMarketInfo[]>();

  metas.forEach((meta, index) => {
    const universe = (meta as Partial<HLPerpMeta> | null)?.universe;
    if (!Array.isArray(universe)) {
      throw new Error(
        `allPerpMetas: entry ${index} has no universe — has the response shape changed?`,
      );
    }
    if (universe.length === 0) return;

    const dexes = new Set(universe.map((market) => hlPerpDexOf(market.name)));
    if (dexes.size !== 1 || dexes.has(null)) {
      const seen = [...dexes].map((dex) => (dex === null ? 'non-perp' : dex || 'main')).join(', ');
      throw new Error(`allPerpMetas: entry ${index} mixes markets of several dexes (${seen})`);
    }

    const [dex] = dexes as Set<string>;
    if (byDex.has(dex)) {
      throw new Error(`allPerpMetas: dex "${dex || 'main'}" is served twice`);
    }
    byDex.set(dex, universe);
  });

  return byDex;
}

/**
 * Les dex HIP-3 où il reste au moins un marché à choisir, dans l'ordre où
 * l'exchange les sert.
 */
export function selectableHip3Dexes(universes: PerpUniverses): string[] {
  return [...universes]
    .filter(([dex, universe]) => dex !== '' && universe.some((market) => !market.isDelisted))
    .map(([dex]) => dex);
}

/**
 * Les marchés d'un univers tels que le sélecteur les affiche : **vivants
 * d'abord**, délistés ensuite, chaque groupe dans l'ordre de l'exchange.
 *
 * Les délistés restent visibles — grisés, non cliquables — parce qu'un marché
 * qu'on cherche et qu'on ne trouve pas laisse croire à une panne ; mais ils ne
 * s'intercalent plus entre les vivants : `mkts` en a 23 pour 1 vivant, le dex
 * principal 56 sur 235.
 */
export function pickerMarkets(universe: readonly HLPerpMarketInfo[] | undefined): PickerMarket[] {
  const markets = (universe ?? []).map((market) => ({
    name: market.name,
    isDelisted: market.isDelisted === true,
  }));

  return [...markets.filter((m) => !m.isDelisted), ...markets.filter((m) => m.isDelisted)];
}
