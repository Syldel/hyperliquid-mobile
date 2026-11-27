import type {
  IExchangeStrategy,
  StrategySettings,
  StrategySideKey,
} from '@syldel/trading-shared-types';
import { pruneEmptyRuleBranches } from '../../strategies/domain/strategy-tree.ops';
import type { StrategyBlock } from '../../strategies/models/strategy-document.model';
import { composeSides, sideRulesOf } from './strategy-sides.util';

/**
 * ============================================================================
 * 🧷 LA STRATÉGIE D'UNE PAIRE : UNE ENVELOPPE ET UN BLOC
 *
 * Étape 4d (`docs/strategies/strategy-model.md`) : le builder édite le **bloc**
 * de la copie que garde une paire — comportement de sortie, et par côté ses
 * signaux, latents et protections. Le reste vient du choix de stratégie dans la
 * modale de paire : son nom, son `shortname`, sa description et ses réglages,
 * c'est l'**enveloppe**.
 *
 * Une seule fonction les assemble, pour les trois qui en ont besoin : la
 * modale de paire à l'enregistrement, le builder quand il demande le verdict
 * du bot sur la stratégie réelle de la paire, et la page quand le builder
 * s'ouvre directement depuis la carte. Trois assemblages écrits séparément
 * finiraient par ne pas faire juger au bot ce qui s'enregistre.
 * ============================================================================
 */

/** Ce que la modale de paire choisit : la stratégie du catalogue, et ses réglages. */
export interface PairStrategyEnvelope {
  name: string;
  shortname: string;
  description?: string;
  settings?: StrategySettings;
}

/** L'enveloppe d'une stratégie enregistrée, pour la rouvrir telle quelle. */
export function envelopeOf(strategy: IExchangeStrategy): PairStrategyEnvelope {
  return {
    name: strategy.name,
    shortname: strategy.shortname,
    ...(strategy.description ? { description: strategy.description } : {}),
    ...(strategy.settings ? { settings: strategy.settings } : {}),
  };
}

/**
 * La stratégie à enregistrer sur la paire.
 *
 * `usesRules` vient du catalogue (la stratégie choisie déclare des branches de règles). Une
 * stratégie codée n'a pas de signaux : le bot les refuserait (`SIGNALS_ON_CODED_STRATEGY`). Ceux
 * que le bloc porterait encore — une paire passée d'une stratégie à règles à une codée — sont
 * donc retirés, ses latents et protections gardés. Les branches vides sont élaguées, comme à
 * l'enregistrement d'un document.
 */
export function pairStrategyOf(
  envelope: PairStrategyEnvelope,
  block: StrategyBlock,
  usesRules: boolean,
): IExchangeStrategy {
  const activeOf = (side: StrategySideKey) => block[side]?.signals?.enabled ?? true;
  const settings = envelope.settings;
  return {
    name: envelope.name,
    shortname: envelope.shortname,
    ...(envelope.description ? { description: envelope.description } : {}),
    exitBehavior: block.exitBehavior,
    ...(settings && Object.keys(settings).length > 0 ? { settings } : {}),
    ...composeSides({
      rules: usesRules ? pruneEmptyRuleBranches(sideRulesOf(block)) : null,
      active: { long: activeOf('long'), short: activeOf('short') },
      previous: block,
    }),
  };
}
