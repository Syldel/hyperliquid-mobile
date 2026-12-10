import {
  ceasedConditions,
  signalRulesOf,
  type ExplainedPosition,
  type IExchangeStrategy,
  type PositionSide,
  type RuleBuilderGrammar,
  type RuleNode,
  type RuleTrace,
  type RuleTraceNode,
  type RuleVerdict,
  type TradeExplanation,
} from '@syldel/trading-shared-types';
import { formatRuleNode } from '../../strategies/domain/strategy-format.util';
import { entryBranchNames, entryLabel, exitLabel } from './backtest-display.util';

/**
 * ============================================================================
 * 🔎 L'EXPLICATION D'UN TRADE, MISE EN LIGNES
 *
 * Étape 3b-2 de l'historique des trades. Le bot rend les **traces** d'un trade (`TradeExplanation`,
 * `POST /analysis/explain`) : des verdicts et des valeurs, nœud par nœud, sans aucun libellé. L'app
 * pose chaque nœud de trace sur le nœud de la règle qu'elle a elle-même envoyée, pour savoir ce qu'il
 * compare — et **refuse** une trace qui ne suit pas l'arbre, plutôt que d'afficher des valeurs en face
 * des mauvaises conditions.
 *
 * Rien n'est recalculé : les verdicts et les valeurs sont ceux du bot. Seul l'affichage arrondit.
 * ============================================================================
 */

/** Une ligne de l'arbre expliqué. */
export interface TraceRow {
  /** Le chemin du nœud, dans le vocabulaire du bot : `rules.long.entry.conditions[1]`. */
  path: string;
  /** 0 pour la tête de la règle. */
  depth: number;
  /** `AND`, `OR` ou `NOT` pour un groupe ; la condition, sur une ligne, sinon. */
  label: string;
  verdict: RuleVerdict;
  /** Ce que la condition a comparé, à la bougie tracée ; `null` pour un groupe ou une constante. */
  values: string | null;
  /** Vraie à la bougie d'avant et plus maintenant : ce qui a fait sortir une règle sans sortie. */
  ceased: boolean;
  /** Les valeurs de la bougie d'avant, pour une condition qui a cessé ; `null` sinon. */
  before: string | null;
}

/** Un bloc de l'explication : l'entrée, ou l'une des sorties. */
export interface ExplanationSection {
  title: string;
  /** Ce que les lignes ne disent pas : une sortie retenue, une condition non tracée. */
  note: string | null;
  /** `null` quand rien n'est tracé (un latent, une protection). */
  rows: TraceRow[] | null;
}

/**
 * Une valeur comparée, à six chiffres significatifs : assez pour un prix comme pour un RSI, et le
 * moins possible sur un téléphone. La trace, elle, garde la valeur exacte. `—` quand l'opérande n'avait
 * pas de valeur à cette bougie (historique trop court, indicateur pas encore amorcé).
 */
export function formatTraceValue(value: number | null): string {
  if (value === null || !Number.isFinite(value)) return '—';
  return String(Number(value.toPrecision(6)));
}

function valuesOf(node: RuleTraceNode): string | null {
  const v = formatTraceValue;
  switch (node.type) {
    case 'comparison':
      return `${v(node.left)} vs ${v(node.right)}`;
    case 'cross':
      return `${v(node.previousLeft)} vs ${v(node.previousRight)} → ${v(node.left)} vs ${v(node.right)}`;
    case 'trend':
      return `${v(node.from)} → ${v(node.to)}`;
    default:
      return null;
  }
}

/**
 * L'arbre d'une règle et sa trace, en lignes, dans l'ordre de l'arbre. `before` (la même règle à la
 * bougie d'avant) marque les conditions qui ont cessé d'être vraies, avec leurs valeurs d'alors.
 *
 * Lève si la trace ne suit pas l'arbre — un nœud d'un autre type, un groupe d'une autre taille : c'est
 * le signe qu'elle a été calculée sur une autre règle que celle affichée.
 */
export function traceRows(
  rule: RuleNode,
  trace: RuleTrace,
  options: { before?: RuleTrace; grammar?: Pick<RuleBuilderGrammar, 'crossDirections'> } = {},
): TraceRow[] {
  const ceased = new Set(options.before ? ceasedConditions(options.before, trace) : []);
  const rows: TraceRow[] = [];

  const walk = (
    node: RuleNode,
    traced: RuleTraceNode,
    previous: RuleTraceNode | undefined,
    path: string,
    depth: number,
  ): void => {
    if (node.type !== traced.type) {
      throw new Error(
        `The explanation does not match the rule: ${path} is a ${node.type}, its trace a ${traced.type}.`,
      );
    }
    const isCeased = ceased.has(path);
    rows.push({
      path,
      depth,
      label:
        node.type === 'logical'
          ? // Un groupe nommé (types partagés 0.53.0) se reconnaît d'abord à son nom.
            node.label
            ? `${node.label} · ${node.operator}`
            : node.operator
          : node.type === 'not'
            ? 'NOT'
            : formatRuleNode(node, { maxDepth: 1, grammar: options.grammar }),
      verdict: traced.verdict,
      values: valuesOf(traced),
      ceased: isCeased,
      before: isCeased && previous ? valuesOf(previous) : null,
    });

    if (node.type === 'logical' && traced.type === 'logical') {
      if (node.conditions.length !== traced.children.length) {
        throw new Error(
          `The explanation does not match the rule: ${path} has ${node.conditions.length} conditions, its trace ${traced.children.length}.`,
        );
      }
      const previousChildren = previous?.type === 'logical' ? previous.children : [];
      node.conditions.forEach((child, index) =>
        walk(
          child,
          traced.children[index]!,
          previousChildren[index],
          `${path}.conditions[${index}]`,
          depth + 1,
        ),
      );
    } else if (node.type === 'not' && traced.type === 'not') {
      walk(
        node.condition,
        traced.child,
        previous?.type === 'not' ? previous.child : undefined,
        `${path}.condition`,
        depth + 1,
      );
    }
  };

  walk(rule, trace.root, options.before?.root, trace.rule, 0);
  return rows;
}

const SIDE_NAMES: Record<PositionSide, string> = { LONG: 'long', SHORT: 'short' };

function ruleOf(strategy: IExchangeStrategy, side: PositionSide, rule: 'entry' | 'exit'): RuleNode {
  const node = signalRulesOf(strategy)[side === 'LONG' ? 'long' : 'short']?.[rule];
  if (!node) {
    throw new Error(
      `The explanation traces the ${SIDE_NAMES[side]} ${rule} rule, which this strategy does not have.`,
    );
  }
  return node;
}

/**
 * L'explication d'une position, en blocs : l'entrée, puis chaque sortie, chacune avec les lignes de la
 * règle qui l'a décidée. Les règles sont lues dans la stratégie **envoyée** au bot, celle qu'il a
 * tracée.
 *
 * Lève si l'explication ne correspond pas à la position : autant de sorties, de la même cause, et une
 * trace d'entrée pour une entrée sur signal seulement.
 */
export function explanationSections(
  position: ExplainedPosition,
  explanation: Pick<TradeExplanation, 'entry' | 'exits'>,
  strategy: IExchangeStrategy,
  options: {
    grammar?: Pick<RuleBuilderGrammar, 'crossDirections'>;
    timeLabel: (ms: number) => string;
  },
): ExplanationSection[] {
  const { grammar, timeLabel } = options;
  const { side } = position;
  const opposite: PositionSide = side === 'LONG' ? 'SHORT' : 'LONG';

  if (explanation.exits.length !== position.exits.length) {
    throw new Error(
      `The explanation has ${explanation.exits.length} exit(s) for a position with ${position.exits.length}.`,
    );
  }

  const entry: ExplanationSection =
    position.entryCause.kind === 'latent'
      ? {
          title: `Entry · ${entryLabel(position.entryCause, entryBranchNames(strategy)[side])}`,
          note: 'A limit order filled. The condition that placed it is not traced.',
          rows: null,
        }
      : {
          title: `Entry · ${entryLabel(position.entryCause, entryBranchNames(strategy)[side])}`,
          note: null,
          rows: traceRows(
            ruleOf(strategy, side, 'entry'),
            requireTrace(explanation.entry, 'entry'),
            { grammar },
          ),
        };

  const exits = position.exits.map((leg, index): ExplanationSection => {
    const explained = explanation.exits[index]!;
    if (explained.kind !== leg.cause.kind) {
      throw new Error(
        `The explanation of exit #${index + 1} is a ${explained.kind}, the exit a ${leg.cause.kind}.`,
      );
    }
    const title = `${position.exits.length > 1 ? `Exit #${index + 1}` : 'Exit'} · ${exitLabel(leg)}`;
    const held =
      leg.cause.kind !== 'protection' && leg.cause.decidedAt < leg.time
        ? `Decided at ${timeLabel(leg.cause.decidedAt)}, held by the exit behaviour until ${timeLabel(leg.time)}.`
        : null;
    switch (explained.kind) {
      case 'exit-rule':
        return {
          title,
          note: held,
          rows: traceRows(ruleOf(strategy, side, 'exit'), explained.rule, { grammar }),
        };
      case 'entry-no-longer-true':
        return {
          title,
          note: joinNotes(
            'The entry rule stopped holding: the marked conditions held on the candle before.',
            held,
          ),
          rows: traceRows(ruleOf(strategy, side, 'entry'), explained.after, {
            before: explained.before,
            grammar,
          }),
        };
      case 'reversal':
        return {
          title,
          note: joinNotes(`The ${SIDE_NAMES[opposite]} entry rule became true.`, held),
          rows: traceRows(ruleOf(strategy, opposite, 'entry'), explained.opposite, { grammar }),
        };
      case 'protection':
        return { title, note: 'Its condition is not traced.', rows: null };
    }
  });

  return [entry, ...exits];
}

function requireTrace(trace: RuleTrace | null, what: string): RuleTrace {
  if (!trace) throw new Error(`The explanation has no trace for the ${what} rule.`);
  return trace;
}

function joinNotes(first: string, second: string | null): string {
  return second ? `${first} ${second}` : first;
}
