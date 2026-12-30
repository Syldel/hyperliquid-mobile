import {
  afterNextRender,
  ChangeDetectionStrategy,
  Component,
  computed,
  ElementRef,
  inject,
  Injector,
  input,
  OnInit,
  signal,
  viewChild,
} from '@angular/core';
import {
  AlertController,
  IonButton,
  IonButtons,
  IonContent,
  IonHeader,
  IonIcon,
  IonInput,
  IonItem,
  IonList,
  IonNote,
  IonSelect,
  IonSelectOption,
  IonSpinner,
  IonTextarea,
  IonTitle,
  IonToolbar,
  ModalController,
  ToastController,
} from '@ionic/angular/standalone';
import { NgTemplateOutlet } from '@angular/common';
import { FormGroup } from '@angular/forms';
import { BotService } from '@services/bot.service';
import {
  MAX_STRATEGY_DESCRIPTION_LENGTH,
  type ExitBehaviorMeta,
  type PublicStrategyValidationIssue,
  type StrategySideKey,
} from '@syldel/trading-shared-types';
import { addIcons } from 'ionicons';
import {
  arrowBackOutline,
  arrowUndoOutline,
  chevronForwardOutline,
  createOutline,
  trashOutline,
} from 'ionicons/icons';
import { firstValueFrom } from 'rxjs';
import {
  latentEntryGroup,
  latentList,
  latentListValue,
  type LatentList,
} from '../../../bot-strategies/components/order-editor/latent-list.form';
import { OrderEditorComponent } from '../../../bot-strategies/components/order-editor/order-editor.component';
import { orderFieldProblems } from '../../../bot-strategies/components/order-editor/order-entry.form';
import {
  protectionList,
  protectionListValue,
  protectiveEntryGroup,
  type ProtectionList,
} from '../../../bot-strategies/components/order-editor/protection-list.form';
import { OrderShareBarComponent } from '../../../bot-strategies/components/order-share-bar/order-share-bar.component';
import {
  orderEntryShares,
  shareNotice,
} from '../../../bot-strategies/domain/order-entry-shares.util';
import {
  pairStrategyOf,
  type PairStrategyEnvelope,
} from '../../../bot-strategies/domain/pair-strategy.util';
import { protectionShares } from '../../../bot-strategies/domain/protective-entry-form.util';
import {
  sideOverviews,
  type OrderBarKind,
} from '../../../bot-strategies/domain/side-overview.util';
import type { SaveOutcome } from '../../domain/library-sync.util';
import {
  barShares,
  locateOrder,
  orderBarOf,
  orderPath,
  orderTitle,
  type OrderRef,
} from '../../domain/order-rows.util';
import { locateIssue } from '../../domain/strategy-issues.util';
import { createLogicalGroup } from '../../domain/strategy-node.factory';
import { parentPath, toLocalIssuePath } from '../../domain/strategy-path.util';
import { closingRule } from '../../domain/strategy-readback.util';
import { implicitExitBranchIds } from '../../domain/strategy-summary.util';
import { getAtPath } from '../../domain/strategy-tree.ops';
import {
  DEFAULT_STRATEGY_BRANCHES,
  toExchangeStrategy,
  type StrategyBranch,
  type StrategyDocument,
} from '../../models/strategy-document.model';
import { StrategyBuilderStore } from '../../services/strategy-builder.store';
import { StrategyLibraryService } from '../../services/strategy-library.service';
import { RuleTreeComponent } from '../rule-tree/rule-tree.component';
import { StrategySideComponent, type SideSection } from '../strategy-side/strategy-side.component';

/** Une anomalie, et de quoi ouvrir la fiche où elle se corrige quand elle en a une. */
interface IssueLine {
  where: string;
  message: string;
  reveal?: () => void;
}

interface IssueGroup {
  title: string;
  note?: string;
  issues: IssueLine[];
}

/** Ce que la corbeille de l'en-tête retire. */
interface Removable {
  name: string;
  action: () => void;
}

/**
 * Éditeur d'une stratégie : une **vue d'ensemble** qui la montre en entier, et une **fiche** par
 * chose à éditer — une branche de règles, un ordre, le nom et la sortie.
 *
 * Jusqu'au 2026-12-30, tout était déplié sur une page : 13 écrans de téléphone pour dix ordres. Des
 * accordéons auraient rendu la page longue dès qu'on en ouvre un, défaut que leur connaît le Nielsen
 * Norman Group ; le GDS ne les recommande plus (docs/strategies/overview.md).
 *
 * Le store est fourni ici (`providers`) et pas en racine : chaque ouverture
 * repart d'un brouillon propre, et l'arbre récursif y accède par injection
 * plutôt que par une chaîne d'`input`/`output`.
 */
@Component({
  selector: 'app-strategy-builder-modal',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  providers: [StrategyBuilderStore],
  imports: [
    NgTemplateOutlet,
    IonHeader,
    IonToolbar,
    IonTitle,
    IonButtons,
    IonButton,
    IonIcon,
    IonContent,
    IonList,
    IonItem,
    IonInput,
    IonNote,
    IonTextarea,
    IonSpinner,
    IonSelect,
    IonSelectOption,
    RuleTreeComponent,
    OrderEditorComponent,
    OrderShareBarComponent,
    StrategySideComponent,
  ],
  templateUrl: './strategy-builder-modal.component.html',
  styleUrls: ['./strategy-builder-modal.component.scss'],
})
export class StrategyBuilderModalComponent implements OnInit {
  readonly initialDocument = input<StrategyDocument | null>(null);
  /** Un document neuf (`library.draft`), que la bibliothèque ne range pas avant le premier Save. */
  readonly isNew = input(false);
  /** Branches proposées — voir `DEFAULT_STRATEGY_BRANCHES` pour le choix de les passer en entrée. */
  readonly branches = input<readonly StrategyBranch[]>(DEFAULT_STRATEGY_BRANCHES);
  /**
   * Ouvert sur la **copie d'une paire** (étape 4d) : le bloc édité est celui de la paire, et rien
   * n'est écrit dans la bibliothèque. Le bot juge la stratégie réelle de la paire — son
   * enveloppe (`shortname`, réglages) et le bloc —, codée ou à règles. `null` : un document de la
   * bibliothèque, qu'enregistrer range dans la bibliothèque.
   *
   * Avant 4d, le builder ouvert depuis une paire rangeait un document neuf dans la bibliothèque à
   * chaque édition, protections de la paire comprises.
   */
  readonly pairCopy = input<{ pairName: string; envelope: PairStrategyEnvelope } | null>(null);

  /** La borne du compte : au-delà, le document ne se synchroniserait pas. */
  readonly maxDescription = MAX_STRATEGY_DESCRIPTION_LENGTH;

  readonly store = inject(StrategyBuilderStore);
  private readonly bot = inject(BotService);
  private readonly library = inject(StrategyLibraryService);
  private readonly modalCtrl = inject(ModalController);
  private readonly toastCtrl = inject(ToastController);
  private readonly alertCtrl = inject(AlertController);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly injector = inject(Injector);
  private readonly content = viewChild(IonContent);

  /**
   * La fermeture est acquise. Une réponse du bot arrivée après un abandon ne doit plus fermer de
   * modale : ce serait celle d'en dessous, qui recevrait ce document comme le sien.
   */
  private closed = false;

  /** Le builder ne peut rien afficher sans la grammaire et le catalogue du bot. */
  readonly metaLoading = signal(true);
  readonly metaFailed = signal(false);
  readonly saving = signal(false);

  /** Les comportements de sortie, tels que le bot les déclare (`globalOptions.exitBehaviors`). */
  readonly exitBehaviors = signal<ExitBehaviorMeta[]>([]);

  private readonly exitBehaviorMeta = computed(() =>
    this.exitBehaviors().find((option) => option.value === this.store.exitBehavior()),
  );
  readonly exitBehaviorDescription = computed(() => this.exitBehaviorMeta()?.description ?? '');
  /** Le code brut quand le bot ne déclare pas ce comportement : mieux vaut lui qu'une ligne vide. */
  readonly exitBehaviorLabel = computed(
    () => this.exitBehaviorMeta()?.label ?? this.store.exitBehavior(),
  );

  /**
   * Les branches regroupées par côté, dans l'ordre où elles sont déclarées : c'est un côté qui
   * s'allume ou s'éteint, et la phrase de sortie parle d'un côté, pas d'une branche.
   */
  readonly sides = computed<SideSection[]>(() =>
    // Les deux côtés, toujours : une stratégie codée ne déclare aucune branche de règles, et ses
    // latents et protections s'éditent ici depuis que la modale Protective est retirée (4d).
    (['long', 'short'] as const).map((key) => ({
      key,
      label: key === 'long' ? 'Long' : 'Short',
      branches: this.branches().filter((branch) => branch.id.startsWith(`${key}.`)),
    })),
  );

  /**
   * Branches sous lesquelles annoncer la sortie implicite du moteur — voir
   * `implicitExitBranchIds`. Suit `store.rules()`, un vrai signal : `branches`
   * est une entrée de modale, constante pour la vie du composant.
   */
  private readonly implicitExitBranches = computed(
    () => new Set(implicitExitBranchIds(this.store.rules(), this.branches())),
  );

  /**
   * Les protections de chaque côté (étape 4b). Le formulaire juge les champs ; le store reçoit les
   * protections qu'il décrit à chaque changement (`onOrderChanged`), et c'est lui qui compose le bloc.
   */
  protections = new FormGroup<Record<StrategySideKey, ProtectionList>>({
    long: protectionList([]),
    short: protectionList([]),
  });

  /** Les latents de chaque côté (étape 4c), sous le même contrat que les protections. */
  latents = new FormGroup<Record<StrategySideKey, LatentList>>({
    long: latentList([]),
    short: latentList([]),
  });

  /**
   * La fiche ouverte : un ordre, ou le nom et la sortie. Une branche de règles, elle, s'ouvre par
   * `store.focusedPath`, que l'arbre récursif pousse lui-même vers ses groupes profonds.
   */
  readonly sheet = signal<OrderRef | 'settings' | null>(null);
  readonly onOverview = computed(() => !this.sheet() && !this.store.focusedPath());

  /** Où en était la vue d'ensemble quand on l'a quittée : la flèche y ramène. */
  private overviewTop = 0;

  /** La branche affichée, quand c'est elle et non un de ses groupes profonds. */
  readonly openBranch = computed(() =>
    this.branches().find((branch) => this.branchPath(branch) === this.store.focusedPath()),
  );

  readonly openOrder = computed(() => {
    const ref = this.sheet();
    if (!ref || ref === 'settings') return null;
    const block = this.store.block();
    const drawn = orderBarOf(block, ref);
    return {
      ref,
      title: orderTitle(block, ref),
      form: this.orderForm(ref),
      drawn: drawn && { ...drawn, notice: shareNotice(barShares(drawn.bar)) },
    };
  });

  readonly title = computed(() => {
    if (this.store.focusedPath()) return this.openBranch()?.label ?? 'Condition group';
    if (this.sheet() === 'settings') return this.pairCopy() ? 'Exit behavior' : 'Name and exit';
    return this.openOrder()?.title ?? 'Edit strategy';
  });

  /** Ce que la corbeille retire : la branche ou l'ordre affiché. Rien sur la vue d'ensemble. */
  readonly removable = computed<Removable | null>(() => {
    const branch = this.openBranch();
    if (branch) {
      return {
        name: branch.label,
        action: () => this.store.setBranch(this.branchPath(branch), undefined),
      };
    }
    const order = this.openOrder();
    return order && { name: order.title, action: () => this.removeOrder(order.ref) };
  });

  /** La légende des barres n'a de sens qu'avec une barre à l'écran. */
  readonly hasOrders = computed(() =>
    sideOverviews(this.store.block()).some(({ bars }) => bars.length > 0),
  );

  /**
   * Les ordres dont un champ est hors de ses bornes. Les formulaires ne sont pas des signaux : c'est
   * le bloc, réécrit à chacune de leurs modifications, qui fait relire leur état.
   */
  private readonly invalidOrders = computed(() => {
    const block = this.store.block();
    return (['long', 'short'] as const).flatMap((side) =>
      (['latent', 'protective'] as const).flatMap((list) =>
        this.orderList(side, list).controls.flatMap((group, index) => {
          const ref: OrderRef = { side, list, index };
          const problems = orderFieldProblems(group.controls);
          return problems.length > 0
            ? [
                {
                  ref,
                  title: orderTitle(block, ref),
                  message: problems.map(({ message }) => message).join(' · '),
                },
              ]
            : [];
        }),
      ),
    );
  });

  /** Les anomalies de l'app et du bot, chacune sous la ligne de la vue d'ensemble qu'elle vise. */
  private readonly locatedIssues = computed(() => {
    const block = this.store.block();
    const rules = this.store.rules();
    return [...this.store.localIssues(), ...this.store.serverIssues()].flatMap(
      ({ path, message }) => {
        const order = locateOrder(block, path);
        if (order) return [{ path: orderPath(order), message }];
        const rule = locateIssue(rules, path);
        return rule ? [{ path: branchPathOf(rule.groupPath), message }] : [];
      },
    );
  });

  /**
   * Ce qui cloche, par ligne de la vue d'ensemble : une branche (`rules.long.entry`) ou un ordre
   * (`strategy.long.latent[0]`). Un message par ligne, le premier ; la fiche et la liste du haut
   * disent le reste.
   */
  readonly problems = computed<ReadonlyMap<string, string>>(() => {
    const problems = new Map<string, string>();
    const note = (path: string, message: string) => {
      if (!problems.has(path)) problems.set(path, message);
    };
    for (const { ref, message } of this.invalidOrders()) note(orderPath(ref), message);
    for (const { path, message } of this.locatedIssues()) note(path, message);
    return problems;
  });

  /** Ce que l'app ou le bot reproche à la fiche ouverte. Un champ hors bornes, lui, le dit sur place. */
  readonly sheetIssues = computed<string[]>(() => {
    const focused = this.store.focusedPath();
    const order = this.openOrder();
    const here = focused ? branchPathOf(focused) : order && orderPath(order.ref);
    return this.locatedIssues()
      .filter(({ path }) => path === here)
      .map(({ message }) => message);
  });

  /**
   * Ce qui cloche, en tête de la vue d'ensemble et chacun menant à sa fiche. En bas de page jusqu'au
   * 2026-12-30, treize écrans sous le bouton qui venait de refuser.
   */
  readonly issueGroups = computed<IssueGroup[]>(() => {
    const overAllocated = sideOverviews(this.store.block()).flatMap(({ label, bars }) =>
      bars.flatMap((bar) => {
        const notice = shareNotice(barShares(bar));
        return notice?.blocking ? [{ where: `${label} ${bar.label}`, message: notice.text }] : [];
      }),
    );
    return [
      {
        title: 'Fix these before saving',
        issues: [
          ...this.invalidOrders().map(({ ref, title, message }) => ({
            where: title,
            message,
            reveal: () => this.showOrder(ref),
          })),
          ...overAllocated,
        ],
      },
      // Verdict de ce build, montré seulement après un enregistrement : un groupe vide est l'état de
      // départ normal d'une branche, et l'accuser pendant la construction le rendrait inaudible.
      {
        title: 'These rules cannot run yet',
        note: 'The bot was not asked: this build is sure of these.',
        issues: this.store.localIssues().map((issue) => this.issueLine(issue)),
      },
      {
        title: 'The bot rejected this strategy',
        issues: this.store.serverIssues().map((issue) => this.issueLine(issue)),
      },
    ].filter(({ issues }) => issues.length > 0);
  });

  constructor() {
    addIcons({
      arrowBackOutline,
      arrowUndoOutline,
      chevronForwardOutline,
      createOutline,
      trashOutline,
    });
  }

  ngOnInit(): void {
    const document = this.initialDocument();
    if (document) this.store.open(document, this.isNew() ? null : document);
    // Posé ici et non chez les trois appelants : tout ce qui ferme la modale passe par là — Cancel,
    // le bouton retour, Échap, et le balayage des deux ouvertures en feuille.
    const modal = this.host.nativeElement.closest<HTMLIonModalElement>('ion-modal');
    if (modal) modal.canDismiss = (_data, role) => this.confirmDismiss(role);
    this.protections = new FormGroup({
      long: protectionList(document?.block.long?.protective ?? []),
      short: protectionList(document?.block.short?.protective ?? []),
    });
    this.latents = new FormGroup({
      long: latentList(document?.block.long?.latent ?? []),
      short: latentList(document?.block.short?.latent ?? []),
    });

    this.bot.getExchangeFormMetadata().subscribe({
      next: (meta) => {
        this.exitBehaviors.set(meta.globalOptions?.exitBehaviors ?? []);
        this.metaLoading.set(false);
      },
      error: () => {
        this.metaLoading.set(false);
        this.metaFailed.set(true);
      },
    });
  }

  branchPath(branch: StrategyBranch): string {
    return `rules.${branch.id}`;
  }

  hasImplicitExit(branch: StrategyBranch): boolean {
    return this.implicitExitBranches().has(branch.id);
  }

  /**
   * Ce qui ferme une position de ce côté, en une phrase — la règle de l'étape 3 bis
   * (`docs/strategies/strategy-model.md`), lue sur le bloc qui serait enregistré, avec la
   * rédaction de l'avis d'ordre manuel (`signalExitOf`). Dite sur la fiche de la sortie, et `null`
   * pour un côté sans règles, où elle ne parlerait que des protections.
   */
  closingRuleOf(branch: StrategyBranch): string | null {
    const [side, half] = branch.id.split('.') as [StrategySideKey, string];
    const block = this.store.block();
    return half === 'exit' && block[side]?.signals ? closingRule(block, side) : null;
  }

  // ------------------------------------------------------------------ //
  //  Ouvrir et quitter une fiche
  // ------------------------------------------------------------------ //

  async showSettings(): Promise<void> {
    await this.leaveOverview();
    this.sheet.set('settings');
  }

  /** Une branche que la stratégie n'a pas encore s'ouvre vide ; vide, l'enregistrement la retire. */
  async showBranch(path: string): Promise<void> {
    await this.leaveOverview();
    if (getAtPath(this.store.rules(), path) === undefined) {
      this.store.setBranch(path, createLogicalGroup());
    }
    this.store.focus(path);
  }

  async showOrder(ref: OrderRef): Promise<void> {
    await this.leaveOverview();
    // Une fiche rouverte montre d'emblée ce qui l'empêche d'être enregistrée.
    const form = this.orderForm(ref);
    if (form.invalid) form.markAllAsTouched();
    this.sheet.set(ref);
  }

  private async leaveOverview(): Promise<void> {
    this.overviewTop = (await this.content()?.getScrollElement())?.scrollTop ?? 0;
    this.scrollTo(0);
  }

  private backToOverview(): void {
    this.sheet.set(null);
    this.store.focus(null);
    this.scrollTo(this.overviewTop);
  }

  /** Après le rendu : la page qu'on quitte n'a pas la hauteur de celle qui arrive. */
  private scrollTo(top: number): void {
    afterNextRender(() => void this.content()?.scrollToPoint(null, top, 0), {
      injector: this.injector,
    });
  }

  /** Un pas en arrière, ou `false` sur la vue d'ensemble : d'un groupe profond vers sa branche. */
  private goBack(): boolean {
    if (this.onOverview()) return false;
    const focused = this.store.focusedPath();
    if (focused && focused !== branchPathOf(focused)) this.store.focus(branchPathOf(focused));
    else this.backToOverview();
    return true;
  }

  // ------------------------------------------------------------------ //
  //  Les ordres
  // ------------------------------------------------------------------ //

  private orderList(side: StrategySideKey, list: OrderRef['list']): LatentList | ProtectionList {
    return list === 'latent' ? this.latents.controls[side] : this.protections.controls[side];
  }

  private orderForm({ side, list, index }: OrderRef) {
    return this.orderList(side, list).at(index);
  }

  /** Ajouté aux valeurs par défaut, puis ouvert : il prend ce que les autres sans condition laissent. */
  async addOrder(side: StrategySideKey, kind: OrderBarKind): Promise<void> {
    const list = kind === 'latent' ? 'latent' : 'protective';
    if (kind === 'latent') {
      const latents = this.latents.controls[side];
      const sizePercent = 100 - orderEntryShares(latents.getRawValue()).always;
      latents.push(latentEntryGroup({ sizePercent }));
    } else {
      const protections = this.protections.controls[side];
      const sizePercent = 100 - protectionShares(protections.getRawValue(), kind).always;
      protections.push(protectiveEntryGroup({ tpsl: kind, sizePercent }));
    }
    this.writeOrders(side, list);
    await this.showOrder({ side, list, index: this.orderList(side, list).length - 1 });
  }

  onOrderChanged(ref: OrderRef): void {
    this.writeOrders(ref.side, ref.list);
    this.store.forgetServerIssues(orderPath(ref));
  }

  private removeOrder({ side, list, index }: OrderRef): void {
    this.orderList(side, list).removeAt(index);
    this.writeOrders(side, list);
    this.store.forgetServerIssues(parentPath(orderPath({ side, list, index })) ?? '');
  }

  private writeOrders(side: StrategySideKey, list: OrderRef['list']): void {
    if (list === 'latent') {
      this.store.setLatents(side, latentListValue(this.latents.controls[side]));
    } else {
      this.store.setProtections(side, protectionListValue(this.protections.controls[side]));
    }
  }

  /**
   * Retire ce que la fiche montre, après confirmation : la corbeille est à la place du bouton Save
   * de la vue d'ensemble, et un ordre retiré ne se retrouve pas — sa condition ne s'écrit pas ici.
   */
  async remove({ name, action }: Removable): Promise<void> {
    const alert = await this.alertCtrl.create({
      header: `Remove ${name}?`,
      buttons: [
        { text: 'Keep it', role: 'cancel' },
        { text: 'Remove', role: 'destructive' },
      ],
    });
    await alert.present();
    if ((await alert.onDidDismiss()).role !== 'destructive') return;
    // La fiche d'abord : elle ne doit pas se rendre sur un ordre qui n'est plus là.
    this.backToOverview();
    action();
  }

  /**
   * Enregistre le brouillon, puis demande le verdict du bot **quand il y a
   * quelque chose à évaluer**.
   *
   * L'ordre est délibéré : l'enregistrement ne dépend jamais de la validation
   * (un brouillon incomplet reste sauvegardable), mais un désaccord du serveur
   * garde la modale ouverte pour que le rapport soit lu plutôt qu'emporté par
   * la fermeture. Interroger le serveur sur une stratégie que la validation
   * locale sait déjà incomplète n'apprendrait rien : il répéterait les mêmes
   * anomalies de structure.
   */
  async save(): Promise<void> {
    const document = this.store.toDocument();
    if (!document || !this.store.canSave()) return;

    // Un latent ou une protection invalide ne s'enregistre pas, même en brouillon : ses valeurs
    // (une distance vide, une somme au-delà de 100 %) ne décrivent aucun ordre, et le bloc les
    // porterait telles quelles. Ce qui l'empêche est listé en tête, plutôt qu'un bouton grisé sans
    // raison.
    if (this.latents.invalid || this.protections.invalid) {
      await this.report('Not saved — fix what is listed at the top.', 'danger');
      return;
    }

    const pairCopy = this.pairCopy();
    if (pairCopy) {
      await this.applyToPair(document, pairCopy.envelope);
      return;
    }

    this.saving.set(true);
    this.store.noteSaveAttempt();
    this.store.setServerIssues([]);

    try {
      // L'écriture et le verdict échouent pour des raisons sans rapport, et
      // seule la première fait perdre du travail. Les couvrir d'un même `catch`
      // faisait annoncer « Saved. The bot could not be reached » alors que
      // rien n'avait été écrit — l'exact contraire de ce qui venait de se
      // passer, et la modale se fermait par-dessus.
      let outcome: SaveOutcome;
      const read = this.store.stored();

      try {
        outcome = await this.library.save(document, read);
      } catch {
        // Modale laissée ouverte : la bibliothèque n'a pas pris le brouillon,
        // le fermer le perdrait.
        await this.toast('Not saved — the library could not be written.', 'danger');
        return;
      }

      const saved = outcome.document;
      if (outcome.kind === 'newer-kept') {
        // L'écran montre l'ancienne version, sans rien à en garder : y rester inviterait à
        // l'éditer et à fabriquer une copie pour rien.
        await this.explainOutcome(outcome, read?.name ?? document.name);
        await this.close(saved);
        return;
      }
      this.store.noteSaved(document, saved);
      if (outcome.kind === 'kept-as-copy') {
        await this.explainOutcome(outcome, read?.name ?? document.name);
      }

      // Anomalies dont ce build est certain : il y a un rapport à lire, donc la
      // modale reste ouverte — exactement le précédent du refus serveur.
      // Interroger le bot n'apprendrait rien, il répéterait ces anomalies de
      // structure. Mais fermer sans un mot laissait croire qu'il avait validé.
      if (this.store.localIssues().length > 0) {
        await this.report(
          'Saved as a draft — fix what is listed at the top before it can run.',
          'warning',
        );
        return;
      }

      // Pas de rapport à lire, juste un fait : rien qui puisse agir — aucun
      // côté allumé, ni latent ni protection. On le dit et on ferme, plutôt que
      // de retenir l'utilisateur devant une liste vide.
      if (!this.store.canAttach()) {
        await this.toast(
          'Saved as a draft — nothing in it can open or protect a position yet.',
          'medium',
        );
        await this.close(saved);
        return;
      }

      try {
        // Le bloc tel qu'il vient d'être écrit : interrupteurs et comportement
        // de sortie compris, ce que le bot jugerait sur une paire.
        const result = await firstValueFrom(this.bot.validateStrategy(toExchangeStrategy(saved)));

        if (result.valid) {
          await this.close(saved);
          return;
        }

        this.store.setServerIssues(result.issues);
        await this.report('Saved, but the bot rejected it — see the top.', 'warning');
      } catch {
        // La stratégie est écrite : seul le verdict manque. On rend le document
        // que la bibliothèque a écrit, horodatage compris — pas une
        // reconstruction du brouillon à l'écran.
        await this.toast('Saved. The bot could not be reached to validate it.', 'warning');
        await this.close(saved);
      }
    } finally {
      this.saving.set(false);
    }
  }

  /**
   * Rend la copie éditée à la paire, après le verdict du bot sur la stratégie **réelle** de la
   * paire (`pairStrategyOf`). Rien n'est écrit ici : c'est la paire qui s'enregistre ensuite.
   *
   * Pas de brouillon dans ce mode : une paire ne s'enregistre pas avec des règles que ce build sait
   * cassées, ni avec ce que le bot refuse. La modale reste donc ouverte sur le rapport. Bot
   * injoignable : on le dit et on rend la copie, comme la modale de paire le fait à
   * l'enregistrement — un blocage rendrait la configuration impossible dès que le service tousse.
   */
  private async applyToPair(
    document: StrategyDocument,
    envelope: PairStrategyEnvelope,
  ): Promise<void> {
    this.saving.set(true);
    this.store.noteSaveAttempt();
    this.store.setServerIssues([]);

    try {
      if (this.store.localIssues().length > 0) {
        await this.report('Not applied — fix what is listed at the top first.', 'warning');
        return;
      }

      const strategy = pairStrategyOf(envelope, document.block, this.branches().length > 0);
      try {
        const result = await firstValueFrom(this.bot.validateStrategy(strategy));
        if (!result.valid) {
          this.store.setServerIssues(result.issues);
          await this.report('Not applied — the bot rejected it, see the top.', 'warning');
          return;
        }
      } catch {
        await this.toast('The bot could not be reached to validate this strategy.', 'warning');
      }
      await this.close(document);
    } finally {
      this.saving.set(false);
    }
  }

  /**
   * Chemin de l'anomalie dans le vocabulaire de l'éditeur.
   *
   * Le serveur situe depuis la stratégie entière (`strategy.long.signals…`) ;
   * l'afficher tel quel montrerait à l'utilisateur une racine qui n'existe pas
   * dans ce qu'il édite. Une anomalie hors de l'arbre garde son chemin d'origine
   * — mieux vaut une racine inattendue qu'un chemin muet.
   */
  issuePath(issue: PublicStrategyValidationIssue): string {
    return toLocalIssuePath(issue.path) ?? issue.path;
  }

  /**
   * Une anomalie, et la fiche où elle se corrige : celle de l'ordre, ou le **groupe** qui contient le
   * nœud visé. Le groupe et non le nœud : une anomalie désigne souvent un opérande, et le montrer
   * seul le priverait de ce qui le rend lisible — la condition qui l'entoure. L'arbre y signale la
   * ligne fautive.
   */
  private issueLine(issue: PublicStrategyValidationIssue): IssueLine {
    const block = this.store.block();
    const order = locateOrder(block, issue.path);
    if (order) {
      return {
        where: orderTitle(block, order),
        message: issue.message,
        reveal: () => this.showOrder(order),
      };
    }
    const rule = locateIssue(this.store.rules(), issue.path);
    return {
      where: this.issuePath(issue),
      message: issue.message,
      ...(rule ? { reveal: () => this.showBranch(rule.groupPath) } : {}),
    };
  }

  cancel(): void {
    if (!this.goBack()) void this.modalCtrl.dismiss(null, 'cancel');
  }

  /**
   * Ce qui ferme la modale passe ici (`canDismiss`) : des modifications non enregistrées ne se
   * perdent que sur demande. `confirm` est la fermeture d'un enregistrement, qui n'a rien à perdre.
   *
   * `backdrop` est aussi le bouton retour du téléphone : sur une fiche, il ramène à la vue
   * d'ensemble, comme la flèche, au lieu de proposer d'abandonner l'édition.
   */
  async confirmDismiss(role?: string): Promise<boolean> {
    if (role === 'backdrop' && this.goBack()) return false;
    if (role !== 'confirm' && this.store.dirty() && !(await this.askToDiscard())) return false;
    this.closed = true;
    return true;
  }

  private async askToDiscard(): Promise<boolean> {
    const alert = await this.alertCtrl.create({
      header: 'Discard your changes?',
      message: this.pairCopy()
        ? 'What you changed here has not been applied to the pair.'
        : 'What you changed here has not been saved.',
      buttons: [
        { text: 'Keep editing', role: 'cancel' },
        { text: 'Discard', role: 'destructive' },
      ],
    });
    await alert.present();
    return (await alert.onDidDismiss()).role === 'destructive';
  }

  /** Rend le document à l'appelant, sauf si la modale a été abandonnée entre-temps. */
  private async close(document: StrategyDocument): Promise<void> {
    if (this.closed) return;
    await this.modalCtrl.dismiss(document, 'confirm');
  }

  /**
   * Un autre appareil a touché à la stratégie pendant l'édition : `name` est celui sous lequel elle
   * était ouverte. Une alerte et non un toast : le travail est ailleurs que là où on l'attend.
   */
  private async explainOutcome(
    outcome: Exclude<SaveOutcome, { kind: 'written' }>,
    name: string,
  ): Promise<void> {
    const deleted = outcome.kind === 'kept-as-copy' && outcome.since === 'deleted';
    const rest =
      outcome.kind === 'newer-kept'
        ? 'You had changed nothing, so that version is kept.'
        : deleted
          ? `Your version is kept as a new strategy, “${outcome.document.name}”.`
          : `That version is kept, and yours is saved as “${outcome.document.name}”.`;
    const alert = await this.alertCtrl.create({
      header: deleted ? 'Deleted on another device' : 'Changed on another device',
      message: `“${name}” was ${deleted ? 'deleted' : 'changed'} on another device while it was open here. ${rest}`,
      buttons: ['OK'],
    });
    await alert.present();
    await alert.onDidDismiss();
  }

  /** Un refus dont le détail est listé en tête de la vue d'ensemble : on l'y amène. */
  private async report(message: string, color: string): Promise<void> {
    this.scrollTo(0);
    await this.toast(message, color);
  }

  private async toast(message: string, color: string): Promise<void> {
    const toast = await this.toastCtrl.create({ message, color, duration: 4000 });
    await toast.present();
  }
}

/** La branche d'un chemin de l'arbre : `rules.long.entry.conditions[0]` → `rules.long.entry`. */
function branchPathOf(path: string): string {
  return path.split('.').slice(0, 3).join('.');
}
