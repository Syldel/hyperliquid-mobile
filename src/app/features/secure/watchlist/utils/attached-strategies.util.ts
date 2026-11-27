import { backtestabilityOf } from '@syldel/trading-shared-types';
import { isLocallyExecutable } from '../../strategies/domain/strategy-issues.util';
import {
  documentRules,
  toExchangeStrategy,
  type StrategyDocument,
} from '../../strategies/models/strategy-document.model';

/**
 * ============================================================================
 * 🧮 ATTACHED STRATEGIES
 * Lesquelles des stratégies attachées à un chart partent réellement au
 * backtest, et lesquelles restent à quai.
 *
 * Le filtre existait déjà, dans `fetchViaAnalysis`, et pour une bonne raison :
 * `POST /analysis` valide les stratégies en bloc et rejette **toute** la
 * requête si l'une d'elles n'a rien à évaluer — emportant les indicateurs, qui
 * n'y sont pour rien. Ce qui manquait, c'est de le dire : la puce d'une
 * stratégie retenue était identique à celle d'une stratégie active, et
 * l'absence de signaux se lisait comme « aucun signal sur cette fenêtre »
 * plutôt que comme « celle-ci n'a jamais été évaluée ».
 *
 * D'où une partition, et non un filtre : les deux côtés sortent du **même**
 * appel, donc ce qui est marqué à l'écran ne peut pas diverger de ce qui est
 * envoyé. Deux prédicats à deux endroits auraient fini par ne plus dire la
 * même chose — et c'est précisément cet écart qui produit un affichage faux.
 * ============================================================================
 */

export interface AttachedStrategyPartition {
  /** Jointes à `AnalysisRequest.strategies` : leurs signaux seront tracés. */
  evaluated: StrategyDocument[];
  /** Retenues, faute de quoi la requête entière serait rejetée. À signaler. */
  skipped: StrategyDocument[];
}

/**
 * Deux prédicats, les deux du paquet partagé. `isLocallyExecutable` sur les
 * règles, actives ou non (le bot valide aussi un côté éteint) : seules les
 * anomalies dont ce build est certain retiennent une stratégie. Et
 * `backtestabilityOf` sur le bloc : depuis le document 2, des règles éteintes
 * des deux côtés font une garde, que `POST /analysis` refuse — et avec elle
 * toute la requête.
 *
 * `isLocallyExecutable` exige des règles d'au moins un côté, et ne juge donc
 * que les documents qui en portent. Un document **sans** règles n'est jugé
 * que par `backtestabilityOf` : fait de latents actifs (étape 4c), il entre, et
 * `POST /analysis` ne demande rien de plus (`collectStrategyIssues`, puis
 * `backtestabilityOf`, dans `AnalysisService`). Sans latent actif non plus,
 * c'est une garde, retenue. Une valeur qui dépend du catalogue — un indicateur
 * que le bot connaît peut-être et pas nous — part quand même : se taire ici
 * reviendrait à décider à la place du serveur, qui est le seul à faire autorité.
 *
 * L'ordre de chaque côté est celui d'attachement, c'est-à-dire celui de la
 * bande de puces.
 */
export function partitionAttachedStrategies(
  documents: readonly StrategyDocument[],
): AttachedStrategyPartition {
  const evaluated: StrategyDocument[] = [];
  const skipped: StrategyDocument[] = [];

  for (const document of documents) {
    const rules = documentRules(document);
    const hasRules = rules.long !== undefined || rules.short !== undefined;
    const runs =
      (!hasRules || isLocallyExecutable(rules)) &&
      backtestabilityOf(toExchangeStrategy(document)).state === 'backtestable';
    (runs ? evaluated : skipped).push(document);
  }

  return { evaluated, skipped };
}
