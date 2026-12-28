import type {
  IExchangeStrategy,
  LatentOrderEntry,
  ProtectiveOrderEntry,
  RuleBuilderGrammar,
  RuleNode,
  StrategySideKey,
} from '@syldel/trading-shared-types';
import { DEFAULT_FOLLOW_MODE } from '@syldel/trading-shared-types';
import {
  anchorLabel,
  FOLLOW_MODE_LABELS,
} from '../../bot-strategies/domain/order-entry-wording.util';
import { protectiveDistanceLabel } from '../../bot-strategies/domain/protective-distance.util';
import { SIDE_KEYS, SIDE_LABELS } from '../../bot-strategies/domain/strategy-sides.util';
import { signalExitOf } from '../../open-orders/open-form/bot-pair-notice.util';
import {
  ADVANCED_RULES_SHORTNAME,
  blockRules,
  type StrategyBlock,
} from '../models/strategy-document.model';
import { formatRuleNode, type FormatRuleNodeOptions } from './strategy-format.util';
import { implicitExitBranchIds } from './strategy-summary.util';

/**
 * ============================================================================
 * 📖 STRATEGY READBACK
 * Une stratégie relue en clair, telle que l'app l'a comprise.
 *
 * Aucun contrôle ne peut savoir qu'on voulait 21 et pas 9 : les deux sont
 * valides. Seul celui qui a demandé la stratégie le voit, à condition que la
 * valeur soit sous ses yeux. Freqtrade le recommande de la même façon pour sa
 * configuration (`show-config`, « Validate combined result »).
 *
 * D'où deux règles, qui la séparent des résumés de la bibliothèque :
 *
 * - **rien ne se résume** : un groupe profond s'écrit en entier, jamais
 *   « 3 conditions » ;
 * - **un défaut qui décide se dit** : le suivi d'une protection, la sortie qui
 *   n'est pas écrite, l'absence de stop.
 * ============================================================================
 */

export interface ReadbackLine {
  label: string;
  text: string;
}

export interface ReadbackSide {
  title: string;
  lines: ReadbackLine[];
  /** Ce qui ferme une position de ce côté : voir `closingRule`. */
  closing: string;
}

/** Les côtés que la stratégie porte, chacun relu en entier. */
export function strategyReadback(
  block: StrategyBlock,
  grammar?: Pick<RuleBuilderGrammar, 'crossDirections'>,
): ReadbackSide[] {
  const options: FormatRuleNodeOptions = { maxDepth: Infinity, namedParameters: true, grammar };
  const implicitExits = new Set(implicitExitBranchIds(blockRules(block)));

  return SIDE_KEYS.flatMap((side) => {
    const half = block[side];
    if (!half) return [];
    const { signals, latent = [], protective = [] } = half;

    return [
      {
        title: `${SIDE_LABELS[side]}${signals?.enabled === false ? ', rules off' : ''}`,
        lines: [
          ...(signals ? [{ label: 'Entry', text: formatRuleNode(signals.entry, options) }] : []),
          ...(signals?.exit
            ? [{ label: 'Exit', text: formatRuleNode(signals.exit, options) }]
            : implicitExits.has(`${side}.exit`)
              ? [
                  {
                    label: 'Exit',
                    text: 'No exit rules: on the first candle where the entry is no longer true',
                  },
                ]
              : []),
          ...latent.map((entry, index) => latentLine(entry, index, side, options)),
          ...protective.map((entry, index) => protectionLine(entry, index, side, options)),
          // Un stop oublié est valide, et rien d'autre ne le montrerait : son absence se lit.
          ...(protective.some((entry) => entry.tpsl === 'sl' && entry.enabled !== false)
            ? []
            : [
                {
                  label: 'Stop loss',
                  text: `None active: no order would limit the loss of a ${side} position`,
                },
              ]),
        ],
        closing: closingRule(block, side),
      },
    ];
  });
}

/**
 * Ce qui ferme une position de ce côté, en une phrase — la règle de l'étape 3 bis
 * (`docs/strategies/strategy-model.md`), avec la rédaction de l'avis d'ordre manuel
 * (`signalExitOf`).
 */
export function closingRule(block: StrategyBlock, side: StrategySideKey): string {
  const strategy: IExchangeStrategy = { name: '', shortname: ADVANCED_RULES_SHORTNAME, ...block };
  const exit = signalExitOf(strategy, side);
  const position = `a ${side} position`;
  return exit
    ? `A signal closes ${position} when ${exit}.`
    : `No signal closes ${position}: only a protection, or closing it yourself.`;
}

function latentLine(
  entry: LatentOrderEntry,
  index: number,
  side: StrategySideKey,
  options: FormatRuleNodeOptions,
): ReadbackLine {
  // Un latent attend du bon côté du marché : sous l'ancre pour acheter, au-dessus pour vendre.
  const sign = side === 'long' ? '−' : '+';
  return {
    label: `Limit ${side === 'long' ? 'buy' : 'sell'} #${index + 1}`,
    text:
      `${offUnlessEnabled(entry)}${entry.sizePercent}% of the allocation at ` +
      `${priceOf(entry, sign, options)}${conditionOf(entry.condition, options)}`,
  };
}

function protectionLine(
  entry: ProtectiveOrderEntry,
  index: number,
  side: StrategySideKey,
  options: FormatRuleNodeOptions,
): ReadbackLine {
  // Le calcul du bot (`protective-plan.ts`) : un objectif de long et un stop de short sont au-dessus.
  const isTp = entry.tpsl === 'tp';
  const sign = isTp === (side === 'long') ? '+' : '−';
  const follow = FOLLOW_MODE_LABELS[entry.followMode ?? DEFAULT_FOLLOW_MODE];
  return {
    label: `${isTp ? 'Take profit' : 'Stop loss'} #${index + 1}`,
    text:
      `${offUnlessEnabled(entry)}${entry.sizePercent}% of the position at ` +
      `${priceOf(entry, sign, options)}${conditionOf(entry.condition, options)}. ${follow}` +
      (entry.boundedByEntry ? '. Never moves past where it was at entry' : ''),
  };
}

function offUnlessEnabled(entry: { enabled?: boolean }): string {
  return entry.enabled === false ? 'Off: ' : '';
}

function priceOf(
  entry: Pick<LatentOrderEntry, 'anchor' | 'distance'>,
  sign: '+' | '−',
  options: FormatRuleNodeOptions,
): string {
  return `${anchorLabel(entry.anchor, options)} ${sign} ${protectiveDistanceLabel(entry.distance)}`;
}

function conditionOf(condition: RuleNode | undefined, options: FormatRuleNodeOptions): string {
  return condition ? `, only while ${formatRuleNode(condition, options)}` : '';
}
