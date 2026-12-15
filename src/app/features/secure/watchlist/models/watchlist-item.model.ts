import { ActiveIndicator } from '@shared/components/indicator-picker/models/indicator.model';
import { CandleInterval } from '@syldel/hl-shared-types';

/**
 * Stratégie attachée à un chart, par **référence** à la bibliothèque
 * (`StrategyLibraryService`) et jamais par copie.
 *
 * Un tableau, comme `activeIndicators` : plusieurs stratégies peuvent être
 * attachées et visibles en même temps, et `visible` se pilote indépendamment
 * de l'attachement — masquer une stratégie ne la détache pas.
 *
 * Remplace l'ancien `activeStrategy?: AnalysisStrategyRequest | null`, qui
 * dupliquait les règles dans chaque élément de watchlist : deux copies de la
 * même stratégie pouvaient diverger sans que rien ne le signale. Voir
 * `migrateLegacyWatchlistStrategies` pour la reprise des données existantes.
 */
export interface StrategyRef {
  strategyId: string;
  visible: boolean;
}

/**
 * Une expression tracée sur le chart, désignée par son `expressionId`.
 *
 * Un id, pas un opérande : ce qui est traçable se déduit des stratégies
 * attachées, et un id qui n'y correspond plus est simplement ignoré au
 * chargement. `visible` se pilote indépendamment de l'attachement, comme pour
 * une stratégie — masquer une courbe ne la retire pas de la requête, ce qui
 * rend le basculement instantané.
 */
export interface ExpressionRef {
  id: string;
  visible: boolean;
}

/**
 * Un chart de la watchlist : sa paire et sa configuration. C'est le document que le compte rangera
 * (`chart_layouts`, voir `docs/watchlist/account-sync.md`).
 *
 * **La paire est l'identité** : un seul chart par paire, et deux appareils qui ajoutent la même
 * paire écrivent le même document au lieu d'en créer deux.
 *
 * `schemaVersion` est la version de **forme** du document. Un document plus récent que ce build
 * (`isNewerThanThisBuild`) n'est ni interprété ni réécrit : le réécrire perdrait les champs que ce
 * build ignore, ce qui est arrivé à `forkedFrom` le 2026-12-02. Tout changement de forme fait donc
 * monter `WATCHLIST_ITEM_SCHEMA_VERSION`.
 */
export interface WatchlistItem {
  coin: string;
  interval: CandleInterval;
  /** L'ajout à la watchlist, en millisecondes. */
  addedAt: number;
  /** La dernière modification faite par l'utilisateur, en millisecondes, horloge de l'appareil. */
  updatedAt: number;
  schemaVersion: number;
  activeIndicators: ActiveIndicator[];
  strategyRefs: StrategyRef[];
  expressionRefs: ExpressionRef[];
}

/** 1 depuis le 2026-12-15 : la forme ci-dessus. Les éléments d'avant n'en portaient pas. */
export const WATCHLIST_ITEM_SCHEMA_VERSION = 1;

/**
 * Un élément tel que l'app l'écrivait avant le 2026-12-15, dans une liste nue par wallet : ni date de
 * modification, ni version de forme, des listes facultatives. Lu par `readWalletWatchlist`, jamais
 * plus écrit.
 */
export interface WatchlistItemV0 {
  coin: string;
  interval: CandleInterval;
  addedAt: number;
  activeIndicators?: ActiveIndicator[];
  strategyRefs?: StrategyRef[];
  expressionRefs?: ExpressionRef[];
}

export const INTERVAL_LABELS: Record<CandleInterval, string> = {
  '1m': '1m',
  '3m': '3m',
  '5m': '5m',
  '15m': '15m',
  '30m': '30m',
  '1h': '1H',
  '2h': '2H',
  '4h': '4H',
  '8h': '8H',
  '12h': '12H',
  '1d': '1D',
  '3d': '3D',
  '1w': '1W',
  '1M': '1M',
};

export interface DatePreset {
  label: string;
  days: number;
  interval: CandleInterval;
}

export const DATE_PRESETS: DatePreset[] = [
  { label: '1D', days: 1, interval: '5m' },
  { label: '1W', days: 7, interval: '1h' },
  { label: '1M', days: 30, interval: '4h' },
  { label: '3M', days: 90, interval: '1d' },
  { label: '6M', days: 180, interval: '1d' },
  { label: '1Y', days: 365, interval: '1d' },
];
