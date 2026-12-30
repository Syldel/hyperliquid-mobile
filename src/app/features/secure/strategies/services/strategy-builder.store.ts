import { computed, Injectable, signal } from '@angular/core';
import type {
  ExitBehavior,
  LogicalGroup,
  LatentOrderEntry,
  ProtectiveOrderEntry,
  PublicStrategyValidationIssue,
  RuleNode,
  StrategyRules,
  StrategySideKey,
} from '@syldel/trading-shared-types';
import { canonicalJson } from '../domain/library-sync.util';
import {
  collectEditorIssues,
  locateIssue,
  unrecognisedNodeIssues,
  withoutServerVerdict,
} from '../domain/strategy-issues.util';
import { createLogicalGroup } from '../domain/strategy-node.factory';
import {
  childPath,
  isPathInside,
  parentPath,
  toLocalIssuePath,
} from '../domain/strategy-path.util';
import {
  appendCondition,
  getAtPath,
  isLogicalGroup,
  pruneEmptyRuleBranches,
  removeAtPath,
  replaceAtPath,
} from '../domain/strategy-tree.ops';
import {
  withSideLatents,
  withSideProtections,
} from '../../bot-strategies/domain/strategy-sides.util';
import {
  blockCanAct,
  DEFAULT_EXIT_BEHAVIOR,
  documentRules,
  withBlockRules,
  type StrategyBlock,
  type StrategyDocument,
} from '../models/strategy-document.model';

/**
 * ============================================================================
 * 🗃️ STRATEGY BUILDER STORE
 * État d'une session d'édition : le brouillon, ce qui y a été touché, et le
 * verdict local qui en découle.
 *
 * Le brouillon est le **bloc** du document (schéma 2) : l'arbre de règles,
 * l'interrupteur de chaque côté et le comportement de sortie. L'arbre se garde
 * à part, sous la forme `StrategyRules` que toutes les opérations et tous les
 * chemins (`rules.long.entry…`) connaissent ; le bloc se recompose à la
 * lecture (`block`), avec les protections (`setProtections`, étape 4b) et les latents
 * (`setLatents`, étape 4c) édités.
 *
 * Fourni **par modale** (`providers: [StrategyBuilderStore]`), pas en racine :
 * deux éditions simultanées ne doivent pas partager un brouillon.
 *
 * Toute modification passe par les opérations d'arbre immuables — le store
 * n'écrit jamais dans un nœud en place. C'est ce qui lui permet de garder un
 * historique en empilant simplement les états précédents, et c'est aussi ce
 * qui préserve les sous-arbres non touchés (réécriture verbatim).
 * ============================================================================
 */
@Injectable()
export class StrategyBuilderStore {
  private readonly _document = signal<StrategyDocument | null>(null);
  /** Voir `stored`. */
  private readonly _stored = signal<StrategyDocument | null>(null);
  /** Le contenu (`contentKey`) à l'ouverture ou au dernier enregistrement : voir `dirty`. */
  private readonly _baseline = signal('');
  private readonly _name = signal('');
  private readonly _description = signal('');
  private readonly _rules = signal<StrategyRules>({});
  /**
   * Les règles de chaque côté décident-elles (`signals.enabled`) ? Hors de l'historique
   * d'annulation, comme le nom : ce sont des réglages directs, pas des éditions de l'arbre.
   */
  private readonly _active = signal<Record<StrategySideKey, boolean>>({ long: true, short: true });
  private readonly _exitBehavior = signal<ExitBehavior>(DEFAULT_EXIT_BEHAVIOR);
  /**
   * Les protections de chaque côté, telles que l'éditeur de la modale les rend. `undefined` : ce
   * côté n'en a jamais porté, et n'en écrira pas. Hors de l'historique d'annulation, comme les
   * interrupteurs : leur formulaire a sa propre édition.
   */
  private readonly _protections = signal<
    Record<StrategySideKey, ProtectiveOrderEntry[] | undefined>
  >({ long: undefined, short: undefined });
  /** Les latents de chaque côté, sous la même règle que les protections (étape 4c). */
  private readonly _latents = signal<Record<StrategySideKey, LatentOrderEntry[] | undefined>>({
    long: undefined,
    short: undefined,
  });
  /** Sous-arbres modifiés pendant CETTE session — voir `partitionStrategyIssues`. */
  private readonly _editedPaths = signal<string[]>([]);
  private readonly _history = signal<{ rules: StrategyRules; editedPaths: string[] }[]>([]);

  /**
   * Sous-arbre affiché seul : une branche ouverte depuis la vue d'ensemble, ou
   * un groupe au-delà des deux niveaux rendus en ligne (`null` = aucun).
   *
   * C'est de l'état de **vue**, pas du document — il est ici et non dans la
   * modale parce que l'arbre est récursif : le poser dans le store évite une
   * chaîne d'`output()` remontant niveau par niveau. Une modale dédiée aurait
   * été l'autre option, mais elle recevrait un injecteur distinct, donc un
   * autre store, donc un autre brouillon.
   */
  private readonly _focusedPath = signal<string | null>(null);
  private readonly _serverIssues = signal<PublicStrategyValidationIssue[]>([]);

  /**
   * `true` dès que l'utilisateur a demandé un enregistrement.
   *
   * Sépare « ce build est certain que ces règles ne tourneront pas » de « il
   * est temps de le dire ». Un groupe logique vide est l'état de départ normal
   * d'une branche : l'accuser pendant la construction ferait crier l'éditeur
   * sur un brouillon en cours, et rendrait le signalement inaudible au moment
   * où il compte. Enregistrer, c'est déclarer avoir fini — c'est là que le
   * verdict devient un reproche.
   */
  private readonly _saveAttempted = signal(false);

  readonly document = this._document.asReadonly();
  /**
   * Ce que la bibliothèque rangeait quand on l'a lu, ou à notre dernier enregistrement ; `null` tant
   * qu'un document neuf n'a pas été enregistré. C'est ce qu'on a le droit de remplacer (`applySave`).
   */
  readonly stored = this._stored.asReadonly();
  readonly name = this._name.asReadonly();
  /** Le texte à l'écran, espaces compris. Ce qui serait enregistré : `savedDescription`. */
  readonly description = this._description.asReadonly();
  readonly rules = this._rules.asReadonly();
  readonly active = this._active.asReadonly();
  readonly exitBehavior = this._exitBehavior.asReadonly();

  /**
   * Le bloc tel qu'il serait enregistré : règles élaguées, interrupteurs, comportement de sortie,
   * latents et protections édités. C'est lui que le bot valide et que les notes de sortie
   * décrivent — pas l'arbre à l'écran.
   */
  readonly block = computed<StrategyBlock>(() => {
    const withRules = withBlockRules(
      { ...(this._document()?.block ?? {}), exitBehavior: this._exitBehavior() },
      pruneEmptyRuleBranches(this._rules()),
      this._active(),
    );
    const protections = this._protections();
    const latents = this._latents();
    return (['long', 'short'] as const).reduce(
      (block, side) =>
        withSideProtections(withSideLatents(block, side, latents[side]), side, protections[side]),
      withRules,
    );
  });

  /**
   * La description telle qu'elle serait enregistrée : sans espaces autour, absente si elle est vide.
   * Celle du document, au caractère près, tant que seuls ces espaces les séparent : ouvrir puis
   * enregistrer sans rien changer ne doit pas fabriquer une différence, donc un conflit.
   */
  private readonly savedDescription = computed(() => {
    const typed = this._description().trim();
    const held = this._document()?.description;
    if (typed === (held ?? '').trim()) return held;
    return typed === '' ? undefined : typed;
  });

  /**
   * Fermer maintenant perdrait-il une modification ? Jugé sur ce qui serait enregistré : une branche
   * ajoutée et laissée vide, ou une modification défaite à la main, n'a rien à perdre.
   */
  readonly dirty = computed(
    () =>
      contentKey(this._name().trim(), this.savedDescription(), this.block()) !== this._baseline(),
  );
  readonly editedPaths = this._editedPaths.asReadonly();
  readonly focusedPath = this._focusedPath.asReadonly();
  readonly canUndo = computed(() => this._history().length > 0);

  focus(path: string | null): void {
    this._focusedPath.set(path);
  }

  readonly issues = computed(() => collectEditorIssues(this._rules(), this._editedPaths()));

  /**
   * Anomalies renvoyées par le dernier verdict du bot.
   *
   * Elles vivent ici et non dans la modale parce que deux vues en ont besoin :
   * la liste qui les énumère, et l'arbre qui doit signaler les lignes visées.
   */
  readonly serverIssues = this._serverIssues.asReadonly();

  /**
   * Lignes de l'arbre visées par une anomalie serveur.
   *
   * Recalculé depuis l'arbre courant : un chemin que l'édition a rendu caduc
   * cesse de désigner quoi que ce soit, sans qu'on ait à le nettoyer.
   */
  readonly serverIssuePaths = computed(() => {
    const rules = this._rules();

    return new Set(
      this._serverIssues()
        .map((issue) => locateIssue(rules, issue.path)?.nodePath)
        .filter((path) => path !== undefined),
    );
  });

  /** Anomalies dont ce build est certain — elles seules empêchent la mise en service. */
  readonly blockingIssues = computed(() => this.issues().blocking);

  /**
   * Le verdict local tel qu'il doit être **montré** : pendant de
   * `serverIssues`, et affiché par la même liste.
   *
   * Deux différences avec `blockingIssues`, chacune motivée :
   *
   * - il ne dit rien tant que l'utilisateur n'a pas enregistré (voir
   *   `_saveAttempted`) ;
   * - il juge les règles **élaguées**, c'est-à-dire celles qui viennent d'être
   *   écrites dans la bibliothèque, et non le brouillon à l'écran. Sans ça, une
   *   branche vide que `pruneEmptyRuleBranches` retire serait reprochée alors
   *   que le document enregistré ne la porte pas — on demanderait de corriger
   *   un nœud qui n'existe plus.
   *
   * Recalculé à chaque changement : une correction fait disparaître la ligne
   * sans qu'il faille réenregistrer pour s'en rendre compte.
   */
  readonly localIssues = computed(() =>
    this._saveAttempted()
      ? collectEditorIssues(pruneEmptyRuleBranches(this._rules()), this._editedPaths()).blocking
      : [],
  );

  /**
   * Lignes de l'arbre visées par le verdict local.
   *
   * Même raison que `serverIssuePaths` : « Empty group » ou « Missing operand »
   * ne dit rien tant qu'on ne sait pas laquelle des douze conditions il
   * désigne. Les chemins sont situés dans l'arbre **courant**, pas dans sa
   * version élaguée : c'est celui-là que l'utilisateur voit.
   */
  readonly localIssuePaths = computed(() => {
    const rules = this._rules();

    return new Set(
      this.localIssues()
        .map((issue) => locateIssue(rules, issue.path)?.nodePath)
        .filter((path) => path !== undefined),
    );
  });

  /** L'utilisateur vient de demander un enregistrement : le verdict local devient visible. */
  noteSaveAttempt(): void {
    this._saveAttempted.set(true);
  }

  /** Nœuds hérités que ce build ne sait pas interpréter : affichés en lecture seule. */
  readonly deferredIssues = computed(() => this.issues().deferred);

  /**
   * Nœuds en lecture seule dont l'explication « écrit par une version plus
   * récente » tient encore.
   *
   * Deux filtres, pour deux raisons distinctes. Seuls les codes de *valeur non
   * reconnue* rendent un nœud illisible — un indicateur inconnu laisse une
   * condition parfaitement éditable, et l'annoncer en lecture seule était faux.
   * Et une anomalie que le bot a signalée à son tour n'est plus un écart de
   * version : le bandeau se tairait à son sujet, la ligne étant déjà marquée et
   * le message du serveur déjà affiché.
   */
  readonly newerBuildIssues = computed(() =>
    unrecognisedNodeIssues(withoutServerVerdict(this.deferredIssues(), this._serverIssues())),
  );

  /** `true` si le nom est renseigné : seule condition pour enregistrer un brouillon. */
  readonly canSave = computed(() => this._name().trim().length > 0);

  /**
   * `true` si la stratégie peut être backtestée ou envoyée au bot : aucune
   * anomalie bloquante, et quelque chose qui puisse agir — des règles allumées,
   * un latent ou une protection actifs (la règle `NOTHING_CAN_ACT` du bot). Le
   * verdict serveur (`BotService.validateStrategy`) reste requis par-dessus.
   *
   * Des règles éteintes ne suffisent pas, mais leurs anomalies bloquent quand
   * même : le bot valide aussi un côté éteint, qu'on rallume d'un geste.
   */
  readonly canAttach = computed(() => {
    // Le verdict porte sur les règles élaguées de bout en bout. Juger l'arbre
    // à l'écran refusait une stratégie longue parfaitement valide parce qu'un
    // « Add » resté vide traînait du côté short — branche que l'enregistrement
    // retire, et que le bot ne verrait donc jamais.
    const rules = pruneEmptyRuleBranches(this._rules());
    return (
      collectEditorIssues(rules, this._editedPaths()).blocking.length === 0 &&
      blockCanAct(this.block())
    );
  });

  /** `stored` : ce que la bibliothèque range de ce document, `null` s'il est neuf (voir `stored`). */
  open(document: StrategyDocument, stored: StrategyDocument | null = document): void {
    this._document.set(document);
    this._stored.set(stored);
    this._name.set(document.name);
    this._description.set(document.description ?? '');
    this._rules.set(documentRules(document));
    // Un côté sans signaux s'affiche allumé : s'il reçoit des règles, c'est pour qu'elles
    // décident. Un côté éteint l'a été explicitement — même règle que la modale de paire.
    this._active.set({
      long: document.block.long?.signals?.enabled ?? true,
      short: document.block.short?.signals?.enabled ?? true,
    });
    this._exitBehavior.set(document.block.exitBehavior);
    this._protections.set({
      long: document.block.long?.protective,
      short: document.block.short?.protective,
    });
    this._latents.set({
      long: document.block.long?.latent,
      short: document.block.short?.latent,
    });
    this._editedPaths.set([]);
    this._history.set([]);
    this._focusedPath.set(null);
    this._serverIssues.set([]);
    this._saveAttempted.set(false);
    this._baseline.set(contentKey(document.name.trim(), document.description, this.block()));
  }

  /**
   * L'édition continue sur `saved`, le document rangé pour l'enregistrement de `sent` — qui peut
   * être une copie, sous un autre `id` et un autre nom. Ce qui a été changé pendant l'écriture reste
   * à l'écran, et reste à enregistrer.
   */
  noteSaved(sent: StrategyDocument, saved: StrategyDocument): void {
    this._document.set(saved);
    this._stored.set(saved);
    if (this._name().trim() === sent.name) this._name.set(saved.name);
    this._baseline.set(contentKey(saved.name, saved.description, saved.block));
  }

  /** Enregistre le verdict du bot. Un tableau vide efface le précédent. */
  setServerIssues(issues: readonly PublicStrategyValidationIssue[]): void {
    this._serverIssues.set([...issues]);
  }

  /**
   * Oublie le verdict du bot sur un ordre qui vient de changer (`strategy.long.latent[0]`), ou sur
   * toute sa liste après un retrait (`strategy.long.latent`) : les rangs ont glissé, et le garder
   * accuserait l'ordre suivant à la place de celui qu'on a retiré. Ce qui visait la liste entière
   * tombe avec : sa somme a pu changer.
   */
  forgetServerIssues(path: string): void {
    const list = parentPath(path);
    this._serverIssues.update((issues) =>
      issues.filter((issue) => issue.path !== list && !isPathInside(issue.path, path)),
    );
  }

  setName(name: string): void {
    this._name.set(name);
  }

  setDescription(description: string): void {
    this._description.set(description);
  }

  setSideActive(side: StrategySideKey, active: boolean): void {
    this._active.update((current) => ({ ...current, [side]: active }));
  }

  setExitBehavior(exitBehavior: ExitBehavior): void {
    this._exitBehavior.set(exitBehavior);
  }

  /**
   * Les protections d'un côté. Une liste vide s'écrit vide quand le côté en portait déjà — le bot
   * retire alors les SL et TP qu'il a posés —, et ne crée pas de bloc sur un côté qui n'en avait
   * pas : la même règle que la modale Protective (`withSideProtections`).
   */
  setProtections(side: StrategySideKey, entries: ProtectiveOrderEntry[]): void {
    const hadBlock = this._document()?.block[side]?.protective !== undefined;
    this._protections.update((current) => ({
      ...current,
      [side]: entries.length > 0 || hadBlock ? entries : undefined,
    }));
  }

  /**
   * Les latents d'un côté. Une liste vide ne crée pas de bloc sur un côté qui n'en avait pas, et
   * s'écrit vide sur un côté qui en portait : la règle des protections. Pour le bot, vide ou
   * absent reviennent au même — aucun latent, ses ordres limite sont purgés à plat —, mais le
   * document dit ce qui a été retiré.
   */
  setLatents(side: StrategySideKey, entries: LatentOrderEntry[]): void {
    const hadBlock = this._document()?.block[side]?.latent !== undefined;
    this._latents.update((current) => ({
      ...current,
      [side]: entries.length > 0 || hadBlock ? entries : undefined,
    }));
  }

  /** Crée ou remplace une branche entière (`rules.long.entry`, `rules.short.exit`...). */
  setBranch(branchPath: string, group: LogicalGroup | undefined): void {
    const [, side, branch] = branchPath.split('.');
    const rules = this._rules();

    if (group === undefined) {
      this.commit(removeAtPath(rules, branchPath), branchPath);
      return;
    }

    if (rules[side as 'long' | 'short'] !== undefined) {
      this.commit(replaceAtPath(rules, branchPath, group), branchPath);
      return;
    }

    // Côté encore inexistant : `entry` étant obligatoire dans `SideRules`,
    // ouvrir `exit` en premier impose de créer les deux d'un coup — l'`entry`
    // vide reste un `LogicalGroup` valide, seule la validation le signalera.
    const side_ = {
      entry: branch === 'entry' ? group : createLogicalGroup(),
      ...(branch === 'exit' ? { exit: group } : {}),
    };
    this.commit(replaceAtPath(rules, `rules.${side}`, side_), branchPath);
  }

  addCondition(groupPath: string, node: RuleNode): void {
    const rules = this._rules();
    const next = appendCondition(rules, groupPath, node);
    if (next === rules) return;

    const group = getAtPath(next, groupPath);
    const index = isLogicalGroup(group) ? group.conditions.length - 1 : 0;
    this.commit(next, childPath(`${groupPath}.conditions`, index));
  }

  replaceNode(path: string, node: RuleNode): void {
    this.commit(replaceAtPath(this._rules(), path, node), path);
  }

  /**
   * Supprime un nœud, puis **oublie** les chemins édités situés sous le même
   * parent.
   *
   * Une suppression dans un tableau décale les index suivants : un chemin
   * mémorisé comme « édité ici » désignerait alors un autre nœud, et pourrait
   * faire bloquer à tort un nœud hérité qui vient d'y glisser. Les oublier
   * fait perdre un peu de précision, mais dans le sens sûr — au pire une
   * anomalie part au verdict du serveur au lieu d'être tranchée ici.
   */
  removeNode(path: string): void {
    const rules = this._rules();
    const next = removeAtPath(rules, path);
    if (next === rules) return;

    const parent = parentPath(path);
    const kept = parent
      ? this._editedPaths().filter((edited) => !isPathInside(edited, parent))
      : [];

    this.pushHistory();
    this._rules.set(next);
    this._editedPaths.set(kept);

    // Le verdict du bot visait un nœud qui n'existe plus ici : le garder ferait
    // chercher une condition absente.
    this.dropServerIssuesUnder(path);

    // Et si c'était un élément de tableau, les index suivants ont glissé. Un
    // verdict mémorisé sur `conditions[2]` désigne alors le nœud qui était en
    // `conditions[3]` — l'éditeur accuserait une condition saine, avec le
    // message d'une autre. Les oublier fait perdre le reste du rapport de ce
    // groupe, mais dans le sens sûr : le prochain enregistrement en redemande
    // un, alors qu'une accusation fausse, elle, reste à l'écran.
    //
    // Même arbitrage que pour `editedPaths` ci-dessus, et pour la même raison.
    // Ré-indexer les chemins serait plus fin, mais tiendrait sur l'hypothèse
    // qu'on sait rectifier n'importe quelle forme de chemin sans se tromper —
    // une hypothèse dont l'échec serait, précisément, une accusation fausse.
    if (parent && Array.isArray(getAtPath(rules, parent))) {
      this.dropServerIssuesUnder(parent);
    }
  }

  undo(): void {
    const history = this._history();
    const previous = history.at(-1);
    if (!previous) return;

    this._history.set(history.slice(0, -1));
    this._rules.set(previous.rules);
    this._editedPaths.set(previous.editedPaths);
  }

  /** Document prêt à être enregistré : nom et description courants, bloc recomposé (`block`). */
  toDocument(): StrategyDocument | null {
    const document = this._document();
    if (!document) return null;

    const { description: _held, ...rest } = document;
    const description = this.savedDescription();
    return {
      ...rest,
      name: this._name().trim(),
      ...(description !== undefined ? { description } : {}),
      block: this.block(),
    };
  }

  private commit(next: StrategyRules, editedPath: string): void {
    if (next === this._rules()) return;

    this.pushHistory();
    this._rules.set(next);
    this._editedPaths.update((paths) =>
      paths.includes(editedPath) ? paths : [...paths, editedPath],
    );
    this.dropServerIssuesUnder(editedPath);
  }

  /**
   * Oublie les anomalies portant sur le sous-arbre qu'on vient de modifier.
   *
   * Le verdict du bot décrivait un arbre qui n'existe plus à cet endroit :
   * continuer à signaler la ligne laisserait croire que la correction n'a pas
   * pris. Les anomalies des autres branches, elles, restent valables et restent
   * affichées — c'est ce qui permet de les corriger une par une.
   */
  private dropServerIssuesUnder(editedPath: string): void {
    const issues = this._serverIssues();
    if (issues.length === 0) return;

    const kept = issues.filter((issue) => {
      const local = toLocalIssuePath(issue.path);
      return !local || !isPathInside(local, editedPath);
    });

    if (kept.length !== issues.length) this._serverIssues.set(kept);
  }

  private pushHistory(): void {
    this._history.update((history) => [
      ...history.slice(-19),
      { rules: this._rules(), editedPaths: this._editedPaths() },
    ]);
  }
}

/** Le nom, la description et le bloc, comparables à l'ordre des clés près. */
function contentKey(name: string, description: string | undefined, block: StrategyBlock): string {
  return canonicalJson({ name, description: description ?? '', block });
}
