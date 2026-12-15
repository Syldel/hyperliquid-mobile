import type { StrategyRules } from '@syldel/trading-shared-types';
import type { StrategyRef, WatchlistItemV0 } from '../../watchlist/models/watchlist-item.model';
import {
  emptyBlock,
  STRATEGY_DOCUMENT_SCHEMA_VERSION,
  withBlockRules,
  type StrategyDocument,
} from '../models/strategy-document.model';

/**
 * ============================================================================
 * 🔁 LEGACY STRATEGY MIGRATION
 * Reprise des éléments de watchlist écrits avant la bibliothèque, quand un chart
 * portait une **copie** complète de sa stratégie
 * (`activeStrategy?: AnalysisStrategyRequest | null`).
 *
 * Chaque copie porteuse de règles devient un document de bibliothèque — en
 * **conservant son `id`**, ce qui rend la migration idempotente et garde un
 * sens à la référence : deux charts qui pointaient sur la même stratégie
 * retombent sur le même document au lieu d'en créer deux.
 *
 * Une copie sans `rules` (stratégie codée en dur choisie dans une ancienne
 * version) n'a rien à reprendre : le champ est simplement retiré.
 *
 * Fonction pure : elle ne persiste rien et ne connaît aucun service. C'est
 * l'appelant qui écrit les documents récupérés dans la bibliothèque puis les
 * éléments migrés — dans cet ordre, pour qu'une référence ne pointe jamais
 * dans le vide.
 * ============================================================================
 */

/**
 * La copie telle qu'elle a été écrite : l'`AnalysisStrategyRequest` d'alors, avec ses `rules`.
 * Figée ici parce que le type partagé, lui, porte le bloc entier depuis trading-shared-types 0.38.0
 * (`strategy`) : le suivre ferait lire à cette migration un champ que les données stockées n'ont
 * jamais eu.
 */
interface LegacyStrategyCopy {
  id: string;
  name: string;
  rules?: StrategyRules;
}

/** Forme historique, telle qu'elle dort encore dans Preferences. */
type LegacyWatchlistItem = WatchlistItemV0 & {
  activeStrategy?: LegacyStrategyCopy | null;
};

export interface LegacyStrategyMigrationResult {
  items: WatchlistItemV0[];
  /** Documents à écrire dans la bibliothèque avant de persister `items`. */
  recovered: StrategyDocument[];
  /** `false` si rien n'était à migrer — l'appelant peut alors ne rien réécrire. */
  changed: boolean;
}

export function migrateLegacyWatchlistStrategies(
  items: readonly WatchlistItemV0[],
  now: number = Date.now(),
): LegacyStrategyMigrationResult {
  const recovered = new Map<string, StrategyDocument>();
  let changed = false;

  const migrated = items.map((item) => {
    const legacy = item as LegacyWatchlistItem;
    if (!('activeStrategy' in legacy)) return item;

    changed = true;
    const { activeStrategy, ...rest } = legacy;

    if (!activeStrategy?.rules) return rest as WatchlistItemV0;

    if (!recovered.has(activeStrategy.id)) {
      recovered.set(activeStrategy.id, {
        id: activeStrategy.id,
        name: activeStrategy.name,
        // Règles allumées, comportement de sortie par défaut : le bloc sous lequel ce chart
        // évaluait déjà la copie (voir `migrateStrategyDocument`).
        block: withBlockRules(emptyBlock(), activeStrategy.rules),
        createdAt: now,
        updatedAt: now,
        schemaVersion: STRATEGY_DOCUMENT_SCHEMA_VERSION,
      });
    }

    const alreadyReferenced = (rest.strategyRefs ?? []).some(
      (ref) => ref.strategyId === activeStrategy.id,
    );
    const ref: StrategyRef = { strategyId: activeStrategy.id, visible: true };

    return {
      ...rest,
      strategyRefs: alreadyReferenced ? rest.strategyRefs : [...(rest.strategyRefs ?? []), ref],
    } as WatchlistItemV0;
  });

  return {
    items: changed ? migrated : [...items],
    recovered: [...recovered.values()],
    changed,
  };
}
