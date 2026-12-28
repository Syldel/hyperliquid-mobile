import {
  collectStrategyIssues,
  type IndicatorMetadata,
  type PublicStrategyValidationIssue,
  type StrategyValidationIssue,
} from '@syldel/trading-shared-types';
import { toExchangeStrategy, type StrategyDocument } from '../models/strategy-document.model';
import { partitionStrategyIssues } from './strategy-issues.util';
import { childPath } from './strategy-path.util';

/**
 * ============================================================================
 * 🔍 STRATEGY IMPORT CHECK
 * Ce que vaut une stratégie collée, avant qu'elle n'entre dans la bibliothèque.
 *
 * `parseStrategyTransfer` a lu le document ; ici se juge son bloc, avec la
 * validation même du bot. Trois sorts :
 *
 * - **refusée** : un morceau serait lu autrement qu'il n'est écrit. Un champ
 *   inconnu, une valeur illisible, une période oubliée. L'essai réel du
 *   2026-12-24 a tradé une EMA 9 pour un `params: { period: 21 }` ;
 * - **brouillon** : tout se lit, mais le bot ne pourrait pas la faire tourner.
 *   Le builder sait enregistrer ces stratégies-là, donc les exporter : les
 *   refuser perdrait une sauvegarde ;
 * - **prête**.
 *
 * Dans le doute, refusée : un code que ce build ne connaît pas n'est pas un
 * brouillon.
 * ============================================================================
 */

/** Ce que le builder laisse enregistrer sans que ce soit exécutable : lisible, mais inachevé. */
const DRAFT_ISSUE_CODES: ReadonlySet<string> = new Set<StrategyValidationIssue['code']>([
  'NOTHING_CAN_ACT',
  'EMPTY_LOGICAL_CONDITIONS',
  'UNSATISFIABLE_COMPARISON',
  'DUPLICATE_GROUP_LABEL',
]);

type ImportIssue = Pick<PublicStrategyValidationIssue, 'code' | 'path' | 'message'>;

export interface ImportVerdict {
  /** Pourquoi elle n'entre pas ; vide si elle entre. */
  refused: string[];
  /** Pourquoi le bot la refuserait en l'état, quand elle entre comme brouillon. */
  draft: string[];
}

/** Les anomalies du bloc, situées là où le texte collé les écrit : `block.long.signals…`. */
export function importIssues(document: StrategyDocument): StrategyValidationIssue[] {
  return collectStrategyIssues(toExchangeStrategy(document), 'block');
}

/**
 * `true` si le bot peut changer le sort de cette stratégie : tout ce qui la ferait refuser tient à
 * un catalogue, ou à un type, que ce build n'a peut-être pas encore. Sur le reste, il répéterait.
 */
export function needsBotVerdict(issues: readonly StrategyValidationIssue[]): boolean {
  const { blocking, deferred } = partitionStrategyIssues(issues);
  return deferred.length > 0 && blocking.every((issue) => DRAFT_ISSUE_CODES.has(issue.code));
}

/**
 * Le sort d'une stratégie, d'après ses anomalies (les nôtres, ou celles du bot) et le catalogue
 * servi (`null` s'il n'a pas pu être lu : les paramètres oubliés ne sont alors pas cherchés).
 */
export function judgeImport(
  document: StrategyDocument,
  issues: readonly ImportIssue[],
  indicators: readonly IndicatorMetadata[] | null,
): ImportVerdict {
  const refused = [
    ...issues.filter((issue) => !DRAFT_ISSUE_CODES.has(issue.code)).map(messageOf),
    ...missingParameters(document.block, 'block', indicators ?? [], issues),
  ];
  return { refused, draft: refused.length > 0 ? [] : issues.map(messageOf) };
}

/** Le bot situe ses anomalies depuis `strategy`, là où le texte collé écrit `block`. */
function inPastedText(text: string): string {
  return text.replace(/\bstrategy\.(?=\w)/g, 'block.').replace(/\bat strategy\b/g, 'at block');
}

/**
 * La raison, avec sa place. Quelques messages ne la portent pas (indicateur, période, ligne) : dans
 * une stratégie qui écrit dix fois la même EMA, rien ne dirait laquelle corriger.
 */
function messageOf(issue: ImportIssue): string {
  const message = inPastedText(issue.message);
  if (/\bat block\b/.test(message)) return message;
  return `${message} Found at ${issue.path.replace(/^strategy\b/, 'block')}.`;
}

/**
 * Les paramètres d'indicateur que le texte n'écrit pas.
 *
 * Le bot les accepte et prend son défaut : une période oubliée fait trader une EMA 9 sans un mot.
 * Le builder, lui, les écrit toujours tous : une stratégie qu'il a exportée n'est jamais refusée
 * ici.
 *
 * Un opérande déjà signalé est passé : dans `params: { period: 21 }`, la période « manque » parce
 * qu'elle est au mauvais endroit, et le dire deux fois égarerait.
 */
function missingParameters(
  node: unknown,
  path: string,
  indicators: readonly IndicatorMetadata[],
  issues: readonly ImportIssue[],
): string[] {
  if (node === null || typeof node !== 'object') return [];

  if (Array.isArray(node)) {
    return node.flatMap((child, index) =>
      missingParameters(child, childPath(path, index), indicators, issues),
    );
  }

  const record = node as Record<string, unknown>;
  const declared =
    record['type'] === 'indicator'
      ? indicators.find((indicator) => indicator.name === record['name'])
      : undefined;
  const signalled = issues.some((issue) => inPastedText(issue.path).startsWith(`${path}.`));

  return [
    ...(signalled ? [] : (declared?.parameters ?? []))
      .filter((parameter) => (record[parameter.name] ?? null) === null)
      .map(
        (parameter) =>
          `The "${parameter.name}" of ${declared?.name} is missing at ${path}: the bot would ` +
          `take its default, ${parameter.defaultValue}. Write the value you want.`,
      ),
    ...Object.entries(record).flatMap(([key, child]) =>
      missingParameters(child, childPath(path, key), indicators, issues),
    ),
  ];
}
