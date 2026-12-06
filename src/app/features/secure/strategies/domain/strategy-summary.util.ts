import type { StrategyRules } from '@syldel/trading-shared-types';
import {
  DEFAULT_STRATEGY_BRANCHES,
  blockRules,
  type StrategyBranch,
  type StrategyDocument,
} from '../models/strategy-document.model';
import {
  activeLatentsLine,
  activeProtectionsLine,
} from '../../bot-strategies/domain/strategy-sides.util';
import { getAtPath, isLogicalGroup } from './strategy-tree.ops';

/**
 * ============================================================================
 * 🧾 STRATEGY SUMMARY
 * Quelles branches d'une stratégie portent réellement des règles, et comment
 * le dire en une ligne.
 *
 * « Renseignée » veut dire : un `LogicalGroup` avec au moins une condition. Une
 * branche créée puis vidée reste dans l'arbre — `SideRules` impose une `entry`
 * même vide — mais ne compte pas ici : ce résumé décrit ce que la stratégie
 * évalue, pas ce que le document contient.
 *
 * Les branches sont un paramètre plutôt qu'une constante : la bibliothèque
 * locale affiche les quatre branches connues, tandis qu'une paire du bot
 * affiche celles que le catalogue déclare pour la stratégie choisie
 * (`StrategyParameter` de type `rule-builder`).
 * ============================================================================
 */

/** Branches portant au moins une condition, dans l'ordre où elles ont été déclarées. */
export function filledBranches(
  rules: StrategyRules | undefined | null,
  branches: readonly StrategyBranch[] = DEFAULT_STRATEGY_BRANCHES,
): StrategyBranch[] {
  if (!rules) return [];

  return branches.filter((branch) => hasConditions(rules, branch.id));
}

/**
 * Branches sous lesquelles dire qu'un côté **sort dès que son entrée cesse
 * d'être vraie**.
 *
 * C'est ce que fait le moteur du bot quand un côté n'a pas de sortie :
 * `isExit = config.exit ? … : !isEntry` (`StrategyEngineService.executeAdvancedRules`,
 * nest-trading-bot), en backtest comme en live. Sur une condition d'état
 * (`close > EMA(50)`), c'est cohérent : on tient tant que c'est vrai. Sur un
 * événement qui ne dure qu'une bougie (`close crosses above EMA(50)`), chaque
 * trade est refermé à la bougie suivante — et rien ne le laissait deviner.
 *
 * Une sortie créée mais vide compte comme absente : l'enregistrement la retire
 * (`pruneEmptyRuleBranches`), c'est donc bien ce comportement que le bot
 * appliquera.
 *
 * La note se pose sur la branche de sortie quand l'appelant l'affiche, sinon sur
 * celle d'entrée : une stratégie du catalogue peut ne déclarer que des entrées,
 * et le comportement vaut quand même — le taire parce que la branche n'est pas
 * proposée serait précisément le silence qu'on corrige.
 *
 * ⚠️ Ce comportement est une décision du moteur, pas une donnée du catalogue :
 * rien ne le sert à ce build. Si le moteur change, cette note ment — voir
 * docs/strategies/rule-model.md.
 */
export function implicitExitBranchIds(
  rules: StrategyRules | undefined | null,
  branches: readonly StrategyBranch[] = DEFAULT_STRATEGY_BRANCHES,
): string[] {
  if (!rules) return [];

  const offered = new Set(branches.map((branch) => branch.id));
  const annotated: string[] = [];

  // `SideRules` est un type fermé du paquet partagé : c'est de la grammaire,
  // pas du catalogue — les deux côtés ne se découvrent pas à l'exécution.
  for (const side of ['long', 'short'] as const) {
    const entryId = `${side}.entry`;
    const exitId = `${side}.exit`;
    if (!hasConditions(rules, entryId) || hasConditions(rules, exitId)) continue;

    if (offered.has(exitId)) annotated.push(exitId);
    else if (offered.has(entryId)) annotated.push(entryId);
  }

  return annotated;
}

function hasConditions(rules: StrategyRules, branchId: string): boolean {
  const group = getAtPath(rules, `rules.${branchId}`);
  return isLogicalGroup(group) && group.conditions.length > 0;
}

/** Résumé sur une ligne : `Long entry · Long exit`, ou `emptyLabel` si rien n'est renseigné. */
export function branchSummary(
  rules: StrategyRules | undefined | null,
  branches: readonly StrategyBranch[] = DEFAULT_STRATEGY_BRANCHES,
  emptyLabel = 'Draft — no rule yet',
): string {
  const used = filledBranches(rules, branches);
  return used.length > 0 ? used.map((branch) => branch.label).join(' · ') : emptyLabel;
}

/**
 * L'origine d'une copie de la marketplace, en une ligne, ou `null`. C'est ce qui distingue deux
 * documents du même nom — la copie prend le nom publié —, partout où l'on en choisit un.
 */
export function originLine(document: StrategyDocument): string | null {
  const origin = document.forkedFrom;
  return origin ? `From “${origin.name}” v${origin.version} by ${origin.author}` : null;
}

/**
 * Le résumé d'un document de la bibliothèque : ses branches renseignées, chaque côté **éteint**
 * nommé à la suite (« Short rules off »), puis ses latents et ses protections actifs.
 *
 * Un côté éteint garde ses règles, qui ne décident pourtant de rien : les lister sans le dire ferait
 * lire une stratégie longue comme une stratégie des deux côtés.
 */
export function documentSummary(document: Pick<StrategyDocument, 'block'>): string {
  const rules = blockRules(document.block);
  const off = (['long', 'short'] as const)
    .filter((key) => document.block[key]?.signals?.enabled === false)
    .filter((key) => filledBranches(rules).some((branch) => branch.id.startsWith(`${key}.`)))
    .map((key) => `${key === 'long' ? 'Long' : 'Short'} rules off`);
  // Depuis 4b, un document peut porter des protections, et une garde n'a qu'elles : sans cette
  // ligne, elle se résumait en « Draft — no rule yet » (vu dans le sélecteur le 2026-11-26).
  const protections = activeProtectionsLine(document.block);
  // Même raison pour les latents : une stratégie qui n'entre que par eux place des ordres, et ne
  // doit pas passer pour un brouillon dans la marketplace (5e2b).
  const latents = activeLatentsLine(document.block);
  const summary = branchSummary(rules, undefined, protections || latents ? 'No rule' : undefined);
  return [
    summary,
    ...off,
    ...(latents ? [`Latent entries: ${latents}`] : []),
    ...(protections ? [`Protections: ${protections}`] : []),
  ].join(' · ');
}
