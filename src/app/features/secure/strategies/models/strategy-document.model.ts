import type {
  AnalysisStrategyRequest,
  ExitBehavior,
  IExchangeStrategy,
  StrategyForkOrigin,
  StrategyParameter,
  StrategyRules,
  StrategySideKey,
} from '@syldel/trading-shared-types';

/**
 * ============================================================================
 * 📄 STRATEGY DOCUMENT
 * Une stratégie telle que la bibliothèque la conserve : le **bloc** complet
 * qu'une paire du bot exécute, plus ce qu'il faut pour le retrouver et le
 * rouvrir.
 *
 * `block` est **exactement** la partie exécutable du type partagé
 * (`IExchangeStrategy` sans son nom, son `shortname` ni ses `settings`) : le
 * même objet est backtesté par `POST /analysis`, validé par
 * `POST /exchanges/strategies/validate` et posé sur une paire. Les adaptateurs
 * ci-dessous ne font qu'emballer, jamais transformer — c'est ce qui garantit
 * qu'un backtest depuis la bibliothèque mesure ce qu'une paire exécutera
 * (étape 4, `docs/strategies/strategy-model.md`).
 * ============================================================================
 */

/**
 * Incrémenter uniquement si la forme du document change de façon non rétrocompatible.
 *
 * - **1** : `rules` seules (`StrategyRules`). Le comportement de sortie, l'interrupteur de chaque
 *   côté, les latents et les protections se réglaient sur la paire.
 * - **2** (2026-11-26) : `block`, le bloc complet. Un document 1 se migre par
 *   `migrateStrategyDocument`, explicitement, à la lecture de la bibliothèque comme à l'import.
 */
export const STRATEGY_DOCUMENT_SCHEMA_VERSION = 2;

/** Ce qu'une stratégie exécute : `IExchangeStrategy` sans son identité ni ses réglages codés. */
export type StrategyBlock = Pick<IExchangeStrategy, 'exitBehavior' | StrategySideKey>;

/**
 * Le comportement de sortie d'un bloc neuf, ou d'un document 1 migré : celui que le formulaire
 * d'une paire propose par défaut, et sous lequel un document 1 était déjà backtesté et validé — la
 * migration ne change donc le sens de rien.
 */
export const DEFAULT_EXIT_BEHAVIOR: ExitBehavior = 'STRATEGY_SIGNAL';

export interface StrategyDocument {
  id: string;
  name: string;
  description?: string;
  block: StrategyBlock;
  createdAt: number;
  updatedAt: number;
  /**
   * Version de forme du document au moment de l'écriture. Sert aussi de
   * marqueur de provenance : un `schemaVersion` supérieur à
   * `STRATEGY_DOCUMENT_SCHEMA_VERSION` signale un document écrit par un build
   * plus récent, donc susceptible de contenir des nœuds que celui-ci ne sait
   * pas interpréter (voir strategy-issues.util.ts).
   */
  schemaVersion: number;
  /**
   * La version publiée dont cette copie part — sa **base**, pas une attribution. Posée par le
   * compte quand il importe une stratégie de la marketplace, et par lui seul
   * (`POST /marketplace/:publishedId/import`, trading-shared-types 0.47.0).
   *
   * L'app la **porte sans jamais l'écrire** : relue du compte (`documentOfRecord`), renvoyée telle
   * quelle par un remplacement, que le compte accepte s'il la reçoit égale. Une copie dérivée —
   * Duplicate, copie de conflit, import JSON, renvoi au compte, jonction — part **sans elle**
   * (`withoutOrigin`) : ce n'est plus la copie d'une version publiée, et le compte refuserait de la
   * créer avec (`400 FORKED_FROM_SET_BY_ACCOUNT`). Voir `docs/strategies/strategy-model.md`.
   */
  forkedFrom?: StrategyForkOrigin;
}

/**
 * Le document sans son origine : ce que devient une copie **dérivée** d'une copie importée. Rendu
 * tel quel s'il n'en a pas.
 */
export function withoutOrigin(document: StrategyDocument): StrategyDocument {
  if (document.forkedFrom === undefined) return document;
  const { forkedFrom: _origin, ...rest } = document;
  return rest;
}

/**
 * `shortname` de la famille de stratégies pilotée par un arbre de règles.
 *
 * Ce n'est pas une étiquette décorative : le bot aiguille dessus
 * (`pair.strategy?.shortname?.toLowerCase().trim()` dans
 * `HlTradingEngineService`), et `'advanced-rules'` est la seule valeur pour
 * laquelle il exécute réellement `StrategyRules`. Toute autre valeur ferait
 * ignorer l'arbre en silence — d'où une constante unique, partagée par la
 * validation et par l'écriture d'une paire du bot, plutôt qu'une chaîne
 * recopiée à chaque appel.
 */
export const ADVANCED_RULES_SHORTNAME = 'advanced-rules';

/** `true` si le document vient d'un build plus récent que celui-ci. */
export function isFromNewerSchema(document: StrategyDocument): boolean {
  return document.schemaVersion > STRATEGY_DOCUMENT_SCHEMA_VERSION;
}

/**
 * Les règles de chaque côté d'un bloc, **actives ou non** : ce que l'arbre du builder édite, ce
 * que les résumés décrivent. Un côté éteint garde ses règles, qu'il faut pouvoir relire et
 * rallumer.
 */
export function blockRules(block: StrategyBlock | undefined): StrategyRules {
  const rules: StrategyRules = {};
  for (const key of ['long', 'short'] as const) {
    const signals = block?.[key]?.signals;
    if (!signals) continue;
    rules[key] = signals.exit
      ? { entry: signals.entry, exit: signals.exit }
      : { entry: signals.entry };
  }
  return rules;
}

/** Les règles d'un document, actives ou non — voir `blockRules`. */
export function documentRules(document: StrategyDocument): StrategyRules {
  return blockRules(document.block);
}

/**
 * Les règles des seuls côtés **actifs** : celles que le bot évalue.
 *
 * C'est ce qu'un chart doit évaluer. Des règles éteintes n'ouvrent ni ne ferment rien ; dessiner
 * leurs signaux montrerait des entrées que ni le bot ni le backtest ne prennent.
 */
export function activeDocumentRules(document: StrategyDocument): StrategyRules {
  const rules = documentRules(document);
  for (const key of ['long', 'short'] as const) {
    if (document.block[key]?.signals?.enabled !== true) delete rules[key];
  }
  return rules;
}

/**
 * Emballage pour un backtest (`POST /analysis`) — l'`id` du document sert d'`id` de série de signaux.
 *
 * Depuis trading-shared-types 0.38.0, le bot backteste un **bloc** entier, comme il le ferait tourner
 * sur une paire. Depuis le document 2, c'est exactement celui de la bibliothèque : interrupteurs,
 * comportement de sortie, latents et protections compris.
 */
export function toAnalysisRequest(document: StrategyDocument): AnalysisStrategyRequest {
  return {
    id: document.id,
    name: document.name,
    strategy: toExchangeStrategy(document),
  };
}

/**
 * Emballage pour la validation serveur et le backtest : le bloc, avec l'identité d'une stratégie à
 * règles. Rien n'est recomposé — un document est validé et mesuré sous la forme où il est rangé.
 */
export function toExchangeStrategy(document: StrategyDocument): IExchangeStrategy {
  return {
    name: document.name,
    shortname: ADVANCED_RULES_SHORTNAME,
    ...(document.description ? { description: document.description } : {}),
    ...document.block,
  };
}

/**
 * Lecture d'un document rangé ou importé, dans la forme courante.
 *
 * - un document qui porte `block` (2, ou plus récent) est rendu tel quel ;
 * - un document **1** porte `rules` : chaque côté devient ses signaux, **activés**, sans latent ni
 *   protection, avec `DEFAULT_EXIT_BEHAVIOR`. C'est exactement le bloc sous lequel il était déjà
 *   backtesté, validé et posé sur une paire : la migration ne change le sens de rien ;
 * - autre chose : `null`, que l'appelant **dit** — une entrée illisible n'est jamais écartée sans
 *   un mot.
 *
 * Fonction pure, sans horloge : `updatedAt` n'est pas touché, une migration n'est pas une édition.
 * Les autres champs ne sont pas contrôlés ici : la bibliothèque n'écrit qu'eux, et l'import les
 * complète lui-même (`parseStrategyTransfer`).
 */
export function migrateStrategyDocument(raw: unknown): StrategyDocument | null {
  if (!isRecord(raw)) return null;
  if (isRecord(raw['block'])) return raw as unknown as StrategyDocument;

  const rules = raw['rules'];
  if (!isRecord(rules)) return null;

  const { rules: _rules, ...rest } = raw;
  const block: StrategyBlock = { exitBehavior: DEFAULT_EXIT_BEHAVIOR };
  for (const key of ['long', 'short'] as const) {
    const side = (rules as StrategyRules)[key];
    if (side) block[key] = { signals: { enabled: true, ...side } };
  }

  const version = typeof rest['schemaVersion'] === 'number' ? rest['schemaVersion'] : 1;
  return {
    ...(rest as Omit<StrategyDocument, 'block' | 'schemaVersion'>),
    block,
    schemaVersion: Math.max(version, STRATEGY_DOCUMENT_SCHEMA_VERSION),
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Une branche éditable de l'arbre : son chemin relatif et son libellé. */
export interface StrategyBranch {
  /** Suffixe de chemin sous `rules` (`long.entry`), tel que déclaré par `StrategyParameter.id`. */
  id: string;
  label: string;
}

/**
 * Les quatre branches d'une stratégie pilotée par règles.
 *
 * Écrites ici, et non lues depuis `/exchanges/meta`, parce qu'elles ne sont pas
 * un catalogue : `SideRules` est un type fermé du paquet partagé, `long`/`short`
 * × `entry`/`exit` en est la forme exacte. Le serveur les déclare de son côté
 * (`AdvancedRulesStrategyDefinition`) pour piloter un formulaire générique ;
 * l'éditeur les reçoit en entrée, ce qui lui permettra plus tard d'afficher
 * celles qu'une `StrategyMeta` particulière déclare, sans changer de composant.
 */
export const DEFAULT_STRATEGY_BRANCHES: readonly StrategyBranch[] = [
  { id: 'long.entry', label: 'Long entry' },
  { id: 'long.exit', label: 'Long exit' },
  { id: 'short.entry', label: 'Short entry' },
  { id: 'short.exit', label: 'Short exit' },
];

/**
 * Branches éditables déclarées par une entrée du catalogue.
 *
 * `StrategyMeta.parameters` décrit un formulaire ; ses champs `rule-builder`
 * désignent chacun une branche de `rules` par leur `id` (`long.entry`), les
 * autres une clé de `settings`. Lire les branches ici plutôt que d'utiliser
 * `DEFAULT_STRATEGY_BRANCHES` laisse le serveur décider de ce qu'une stratégie
 * donnée expose : une famille future n'ouvrant que le côté long n'aurait pas à
 * afficher deux branches mortes.
 *
 * `[]` pour une stratégie codée en dur — c'est aussi le test « cette stratégie
 * se pilote-t-elle par règles ? ».
 */
export function ruleBranchesOf(
  parameters: readonly StrategyParameter[] | undefined,
): StrategyBranch[] {
  return (parameters ?? [])
    .filter((parameter) => parameter.type === 'rule-builder')
    .map((parameter) => ({ id: parameter.id, label: parameter.label }));
}

/**
 * Document de travail bâti sur la stratégie déjà enregistrée pour une paire du
 * bot, afin de la rouvrir dans le builder. Le bloc est repris **entier** —
 * interrupteurs, comportement de sortie, latents et protections — et rien
 * d'autre : ni `shortname` ni `settings`, que la bibliothèque ne connaît pas.
 *
 * L'`id` vient de l'appelant : `IExchangeStrategy` n'en porte pas, une paire ne
 * peut donc pas se souvenir du document dont elle est issue. Ce que la paire
 * conserve est un instantané, pas une référence — et c'est voulu : éditer une
 * stratégie de la bibliothèque ne doit pas changer en silence ce qu'un bot
 * exécute déjà.
 *
 * `schemaVersion` repart de la version courante pour la même raison : rien
 * dans `IExchangeStrategy` ne dit quel build a écrit ce bloc.
 */
export function toStrategyDocument(
  source: Pick<IExchangeStrategy, 'name' | 'description' | 'exitBehavior' | StrategySideKey>,
  id: string,
): StrategyDocument {
  const now = Date.now();

  return {
    id,
    name: source.name,
    ...(source.description ? { description: source.description } : {}),
    block: {
      exitBehavior: source.exitBehavior,
      ...(source.long ? { long: source.long } : {}),
      ...(source.short ? { short: source.short } : {}),
    },
    createdAt: now,
    updatedAt: now,
    schemaVersion: STRATEGY_DOCUMENT_SCHEMA_VERSION,
  };
}

/**
 * Le bloc peut-il agir : des signaux allumés, un latent ou une protection actifs, d'un côté ou de
 * l'autre. Sinon le bot le refuse (`NOTHING_CAN_ACT`, `collectStrategyIssuesOf` dans
 * trading-shared-types), dont c'est la règle recopiée — un pré-contrôle seulement : son verdict
 * fait autorité.
 */
export function blockCanAct(block: StrategyBlock): boolean {
  return (['long', 'short'] as const).some((key) => {
    const side = block[key];
    return (
      side?.signals?.enabled === true ||
      (side?.latent ?? []).some((entry) => entry.enabled !== false) ||
      (side?.protective ?? []).some((entry) => entry.enabled !== false)
    );
  });
}

/** Le bloc d'une stratégie neuve : aucun côté, le comportement de sortie par défaut. */
export function emptyBlock(): StrategyBlock {
  return { exitBehavior: DEFAULT_EXIT_BEHAVIOR };
}

/**
 * Le bloc avec les règles de chaque côté remplacées.
 *
 * L'interrupteur d'un côté vient de `active` quand il est donné, sinon du bloc ; un côté qui
 * reçoit ses premières règles s'allume — s'il en reçoit, c'est pour qu'elles décident, et un côté
 * éteint l'a été explicitement. Latents et protections sont **reconduits** : changer de règles ne
 * doit pas effacer en silence ce qui protège une position. Un côté qui ne porte plus rien est
 * omis.
 */
export function withBlockRules(
  block: StrategyBlock,
  rules: StrategyRules,
  active: Partial<Readonly<Record<StrategySideKey, boolean>>> = {},
): StrategyBlock {
  const next: StrategyBlock = { exitBehavior: block.exitBehavior };
  for (const key of ['long', 'short'] as const) {
    const sideRules = rules[key];
    const { signals: previous, ...kept } = block[key] ?? {};
    const enabled = active[key] ?? previous?.enabled ?? true;
    const side = { ...(sideRules ? { signals: { enabled, ...sideRules } } : {}), ...kept };
    if (Object.keys(side).length > 0) next[key] = side;
  }
  return next;
}
