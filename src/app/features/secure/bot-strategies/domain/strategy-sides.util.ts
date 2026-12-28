import type {
  IExchangeStrategy,
  LatentOrderEntry,
  ProtectiveOrderEntry,
  SideRules,
  StrategyRules,
  StrategySide,
  StrategySideKey,
} from '@syldel/trading-shared-types';

/**
 * ============================================================================
 * 🧱 UNE STRATÉGIE DE PAIRE, CÔTÉ PAR CÔTÉ (trading-shared-types 0.36.0)
 *
 * Depuis 0.36.0, chaque côté d'une stratégie porte ses signaux (avec un
 * `enabled`), ses entrées latentes et ses protections, et `exitBehavior` vit
 * dans la stratégie. La décision : `docs/strategies/strategy-model.md`.
 *
 * La bibliothèque locale range le même bloc depuis son schéma 2
 * (`StrategyDocument.block`). La modale de paire garde jusqu'à l'étape 4d ses
 * propres contrôles (comportement de sortie, interrupteurs) et ses latents et
 * protections : ce fichier recompose les côtés depuis les règles éditées, sans
 * que la modale de paire ni celle des protections aient à relire une
 * stratégie à leur façon.
 *
 * Aucune valeur du paquet partagé n'est importée : ce sont des types, effacés
 * à la compilation (`no-catalog-imports.spec.ts`).
 * ============================================================================
 */

export const SIDE_KEYS: readonly StrategySideKey[] = ['long', 'short'];

export const SIDE_LABELS: Readonly<Record<StrategySideKey, string>> = {
  long: 'Long',
  short: 'Short',
};

/** Les règles de chaque côté, **actives ou non** : ce que le builder édite. */
export function sideRulesOf(
  strategy: Pick<IExchangeStrategy, StrategySideKey> | undefined,
): StrategyRules {
  const rules: StrategyRules = {};
  for (const key of SIDE_KEYS) {
    const signals = strategy?.[key]?.signals;
    if (!signals) continue;
    rules[key] = signals.exit
      ? { entry: signals.entry, exit: signals.exit }
      : { entry: signals.entry };
  }
  return rules;
}

/** Les règles d'un côté sont-elles actives ? Un côté sans signaux ne l'est pas. */
export function sideSignalsActive(
  strategy: IExchangeStrategy | undefined,
  side: StrategySideKey,
): boolean {
  return strategy?.[side]?.signals?.enabled === true;
}

/**
 * Les deux côtés d'une stratégie à enregistrer.
 *
 * Les signaux viennent des règles éditées, avec l'interrupteur de leur côté ;
 * latents et protections sont **reconduits** depuis la stratégie précédente,
 * côté par côté : ils appartiennent à la paire, et changer de règles ne doit
 * pas effacer en silence les TP/SL réglés dans la modale Protective. Un côté
 * qui ne porte plus rien est omis.
 */
export function composeSides(params: {
  rules: StrategyRules | null;
  active: Readonly<Record<StrategySideKey, boolean>>;
  /** D'où reconduire latents et protections : la stratégie de la paire, ou un bloc. */
  previous: Pick<IExchangeStrategy, StrategySideKey> | undefined;
}): Pick<IExchangeStrategy, StrategySideKey> {
  const sides: Pick<IExchangeStrategy, StrategySideKey> = {};
  for (const key of SIDE_KEYS) {
    const sideRules: SideRules | undefined = params.rules?.[key];
    const previous = params.previous?.[key];
    const side: StrategySide = {
      ...(sideRules ? { signals: { enabled: params.active[key], ...sideRules } } : {}),
      ...(previous?.latent ? { latent: previous.latent } : {}),
      ...(previous?.protective ? { protective: previous.protective } : {}),
    };
    if (Object.keys(side).length > 0) sides[key] = side;
  }
  return sides;
}

/** Les protections d'un côté, telles qu'enregistrées. */
export function sideProtections(
  strategy: IExchangeStrategy | undefined,
  side: StrategySideKey,
): ProtectiveOrderEntry[] {
  return strategy?.[side]?.protective ?? [];
}

/** La stratégie porte-t-elle des protections, d'un côté ou de l'autre ? */
export function hasAnyProtectionBlock(strategy: IExchangeStrategy | undefined): boolean {
  return SIDE_KEYS.some((key) => strategy?.[key]?.protective !== undefined);
}

/**
 * La stratégie avec les protections de ce côté remplacées.
 *
 * `undefined` retire le bloc ; une liste vide l'écrit vide, et ce n'est pas la
 * même chose pour le bot : un côté **sans** bloc laisse une position nue par
 * configuration, un bloc **vide** synchronise avec zéro entrée — et retire
 * donc les SL/TP que le bot a posés. Un côté qui ne porte plus rien est omis.
 */
export function withSideProtections<T extends Pick<IExchangeStrategy, StrategySideKey>>(
  strategy: T,
  side: StrategySideKey,
  entries: ProtectiveOrderEntry[] | undefined,
): T {
  return withSideList(strategy, side, 'protective', entries);
}

/** Les latents d'un côté, remplacés : même règle que `withSideProtections` (étape 4c). */
export function withSideLatents<T extends Pick<IExchangeStrategy, StrategySideKey>>(
  strategy: T,
  side: StrategySideKey,
  entries: LatentOrderEntry[] | undefined,
): T {
  return withSideList(strategy, side, 'latent', entries);
}

function withSideList<
  T extends Pick<IExchangeStrategy, StrategySideKey>,
  K extends 'latent' | 'protective',
>(strategy: T, side: StrategySideKey, key: K, entries: StrategySide[K] | undefined): T {
  const { [key]: _previous, ...rest } = strategy[side] ?? {};
  const updated: StrategySide = entries === undefined ? rest : { ...rest, [key]: entries };
  const { [side]: _side, ...others } = strategy;
  return (Object.keys(updated).length > 0 ? { ...others, [side]: updated } : others) as T;
}

/**
 * L'état d'un côté, pour une pastille de la liste. Le ton est celui du **côté**, vert long et rouge
 * short comme partout dans l'app (`order-labels.util.ts`) ; c'est `active` qui dit allumé ou éteint.
 */
export interface SideState {
  label: string;
  tone: 'success' | 'danger';
  active: boolean;
}

const SIDE_TONES: Readonly<Record<StrategySideKey, SideState['tone']>> = {
  long: 'success',
  short: 'danger',
};

/**
 * L'état des règles de chaque côté qui en porte, pour la liste des paires : un côté éteint n'entre
 * plus et ne fait plus sortir sa position, et ça doit se voir sans ouvrir la paire.
 */
export function ruleStates(strategy: IExchangeStrategy | undefined): SideState[] {
  return SIDE_KEYS.filter((side) => strategy?.[side]?.signals).map((side) => {
    const active = sideSignalsActive(strategy, side);
    return {
      label: `${SIDE_LABELS[side]} ${active ? 'on' : 'off'}`,
      tone: SIDE_TONES[side],
      active,
    };
  });
}

/**
 * Les latents de chaque côté qui en porte, pour la liste des paires : « Long 1 », « Short 1 of 2 »
 * quand certains sont éteints, « Short off » quand tous le sont. Le bot ne pose pas un latent
 * éteint, et un ordre d'entrée qui ne viendra pas doit se voir sans ouvrir la paire.
 */
export function latentStates(strategy: IExchangeStrategy | undefined): SideState[] {
  return SIDE_KEYS.flatMap((side) => {
    const entries = strategy?.[side]?.latent ?? [];
    if (entries.length === 0) return [];
    const on = entries.filter((entry) => entry.enabled !== false).length;
    const count = on === 0 ? 'off' : on === entries.length ? `${on}` : `${on} of ${entries.length}`;
    return [{ label: `${SIDE_LABELS[side]} ${count}`, tone: SIDE_TONES[side], active: on > 0 }];
  });
}

/** Une ligne du résumé des protections : un ou deux côtés, et leurs entrées. */
export interface ProtectionSummaryRow {
  sides: StrategySideKey[];
  entries: ProtectiveOrderEntry[];
}

/**
 * Le résumé des protections d'une paire, pour la liste.
 *
 * Deux côtés identiques — le cas de toute paire migrée, la migration ayant
 * recopié l'ancienne liste unique des deux côtés — tiennent sur une ligne : les
 * répéter doublerait la hauteur de chaque carte sans rien apprendre.
 */
export function protectionSummary(strategy: IExchangeStrategy | undefined): ProtectionSummaryRow[] {
  const long = sideProtections(strategy, 'long');
  const short = sideProtections(strategy, 'short');
  if (long.length > 0 && JSON.stringify(long) === JSON.stringify(short)) {
    return [{ sides: ['long', 'short'], entries: long }];
  }
  return [
    { sides: ['long' as const], entries: long },
    { sides: ['short' as const], entries: short },
  ].filter((row) => row.entries.length > 0);
}

/**
 * Les protections **actives** de chaque côté, en une ligne : « Long 1 SL · Short 1 TP, 2 SL ».
 * `null` quand aucune n'est active.
 *
 * Pour la modale de paire, sous les règles : une garde n'a pas de règle, et « No rule yet » seul
 * laissait croire à une stratégie vide alors qu'elle porte ses SL et TP (vu à 360 px le
 * 2026-11-26). Une protection éteinte n'est pas posée par le bot : elle n'est pas comptée.
 */
export function activeProtectionsLine(
  strategy: Pick<IExchangeStrategy, StrategySideKey> | undefined,
): string | null {
  const parts = SIDE_KEYS.flatMap((side) => {
    const active = sideProtections(strategy as IExchangeStrategy | undefined, side).filter(
      (entry) => entry.enabled !== false,
    );
    const count = (type: 'tp' | 'sl') => active.filter((entry) => entry.tpsl === type).length;
    const kinds = (['tp', 'sl'] as const)
      .filter((type) => count(type) > 0)
      .map((type) => `${count(type)} ${type.toUpperCase()}`);
    return kinds.length > 0 ? [`${SIDE_LABELS[side]} ${kinds.join(', ')}`] : [];
  });
  return parts.length > 0 ? parts.join(' · ') : null;
}

/**
 * Les latents **actifs** de chaque côté, en une ligne : « Long 2 · Short 1 », ou `null`. Pour le
 * résumé de la modale de paire, à côté des protections (étape 4d) : la stratégie d'une paire se
 * lit sans ouvrir le builder. Un latent éteint n'est pas posé : il n'est pas compté.
 */
export function activeLatentsLine(
  strategy: Pick<IExchangeStrategy, StrategySideKey> | undefined,
): string | null {
  const parts = SIDE_KEYS.flatMap((side) => {
    const count = (strategy?.[side]?.latent ?? []).filter((e) => e.enabled !== false).length;
    return count > 0 ? [`${SIDE_LABELS[side]} ${count}`] : [];
  });
  return parts.length > 0 ? parts.join(' · ') : null;
}
