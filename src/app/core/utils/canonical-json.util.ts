/**
 * Du JSON aux clés triées : deux objets égaux au contenu se comparent égaux, quel que soit l'ordre.
 *
 * Le compte rend ses documents dans l'ordre de clés de Mongo, pas dans celui qu'écrit l'app : une
 * comparaison par `JSON.stringify` les dirait différents. Sert à la synchronisation
 * (`core/sync/`), à la provenance des paires (`pair-provenance.util.ts`) et aux gestes sur un chart
 * (`watchlist-store.util.ts`). Déplacé de `library-sync.util.ts` le 2026-12-15, quand il a cessé
 * d'être propre aux stratégies.
 */
export function canonicalJson(value: unknown): string {
  return JSON.stringify(value, (_key, item: unknown) =>
    item !== null && typeof item === 'object' && !Array.isArray(item)
      ? Object.fromEntries(
          Object.entries(item as Record<string, unknown>).sort(([a], [b]) => (a < b ? -1 : 1)),
        )
      : item,
  );
}
