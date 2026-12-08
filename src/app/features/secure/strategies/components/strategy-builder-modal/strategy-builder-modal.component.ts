import {
  ChangeDetectionStrategy,
  Component,
  computed,
  ElementRef,
  inject,
  input,
  OnInit,
  signal,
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
  IonLabel,
  IonList,
  IonNote,
  IonSelect,
  IonSelectOption,
  IonSpinner,
  IonText,
  IonTextarea,
  IonTitle,
  IonToggle,
  IonToolbar,
  ModalController,
  ToastController,
} from '@ionic/angular/standalone';
import { FormGroup } from '@angular/forms';
import { BotService } from '@services/bot.service';
import {
  MAX_STRATEGY_DESCRIPTION_LENGTH,
  type ExitBehaviorMeta,
  type LogicalGroup,
  type PublicStrategyValidationIssue,
  type StrategySideKey,
} from '@syldel/trading-shared-types';
import { addIcons } from 'ionicons';
import { arrowBackOutline, arrowUndoOutline, chevronForwardOutline } from 'ionicons/icons';
import { firstValueFrom } from 'rxjs';
import { LatentListEditorComponent } from '../../../bot-strategies/components/latent-list-editor/latent-list-editor.component';
import {
  latentList,
  latentListValue,
  type LatentList,
} from '../../../bot-strategies/components/latent-list-editor/latent-list.form';
import { ProtectionListEditorComponent } from '../../../bot-strategies/components/protection-list-editor/protection-list-editor.component';
import {
  protectionList,
  protectionListValue,
  type ProtectionList,
} from '../../../bot-strategies/components/protection-list-editor/protection-list.form';
import {
  pairStrategyOf,
  type PairStrategyEnvelope,
} from '../../../bot-strategies/domain/pair-strategy.util';
import { signalExitOf } from '../../../open-orders/open-form/bot-pair-notice.util';
import type { SaveOutcome } from '../../domain/library-sync.util';
import { locateIssue } from '../../domain/strategy-issues.util';
import { createLogicalGroup } from '../../domain/strategy-node.factory';
import { toLocalIssuePath } from '../../domain/strategy-path.util';
import { implicitExitBranchIds } from '../../domain/strategy-summary.util';
import { getAtPath, isLogicalGroup } from '../../domain/strategy-tree.ops';
import {
  ADVANCED_RULES_SHORTNAME,
  DEFAULT_STRATEGY_BRANCHES,
  toExchangeStrategy,
  type StrategyBranch,
  type StrategyDocument,
} from '../../models/strategy-document.model';
import { StrategyBuilderStore } from '../../services/strategy-builder.store';
import { StrategyLibraryService } from '../../services/strategy-library.service';
import { RuleTreeComponent } from '../rule-tree/rule-tree.component';

/** Les branches d'un côté, et ce qui s'y règle d'un geste. */
interface SideSection {
  key: StrategySideKey;
  label: string;
  branches: StrategyBranch[];
}

/**
 * Éditeur d'une stratégie : son nom, sa description, son comportement de sortie, et pour chaque
 * côté ses branches de règles et leur interrupteur (le bloc du document 2).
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
    IonHeader,
    IonToolbar,
    IonTitle,
    IonButtons,
    IonButton,
    IonIcon,
    IonContent,
    IonList,
    IonItem,
    IonLabel,
    IonInput,
    IonNote,
    IonText,
    IonTextarea,
    IonSpinner,
    IonSelect,
    IonSelectOption,
    IonToggle,
    RuleTreeComponent,
    LatentListEditorComponent,
    ProtectionListEditorComponent,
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

  readonly exitBehaviorDescription = computed(
    () =>
      this.exitBehaviors().find((option) => option.value === this.store.exitBehavior())
        ?.description ?? '',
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
   * Anomalies renvoyées par le bot au dernier enregistrement — il fait autorité.
   * Conservées dans le store, que l'arbre consulte pour signaler ses lignes.
   */
  readonly serverIssues = this.store.serverIssues;

  /**
   * Branches sous lesquelles annoncer la sortie implicite du moteur — voir
   * `implicitExitBranchIds`. Suit `store.rules()`, un vrai signal : `branches`
   * est une entrée de modale, constante pour la vie du composant.
   */
  private readonly implicitExitBranches = computed(
    () => new Set(implicitExitBranchIds(this.store.rules(), this.branches())),
  );

  /**
   * Les protections de chaque côté, éditées par le composant de la modale Protective (étape 4b).
   * Le formulaire juge les champs ; le store reçoit les protections qu'il décrit à chaque
   * changement (`onProtectionsChanged`), et c'est lui qui compose le bloc.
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

  constructor() {
    addIcons({ arrowBackOutline, arrowUndoOutline, chevronForwardOutline });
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

  branchGroup(branch: StrategyBranch): LogicalGroup | null {
    const node = getAtPath(this.store.rules(), this.branchPath(branch));
    return isLogicalGroup(node) ? node : null;
  }

  enableBranch(branch: StrategyBranch): void {
    this.store.setBranch(this.branchPath(branch), createLogicalGroup());
  }

  disableBranch(branch: StrategyBranch): void {
    this.store.setBranch(this.branchPath(branch), undefined);
  }

  hasImplicitExit(branch: StrategyBranch): boolean {
    return this.implicitExitBranches().has(branch.id);
  }

  onProtectionsChanged(side: StrategySideKey): void {
    this.store.setProtections(side, protectionListValue(this.protections.controls[side]));
  }

  onLatentsChanged(side: StrategySideKey): void {
    this.store.setLatents(side, latentListValue(this.latents.controls[side]));
  }

  /** Le côté porte-t-il des règles ? Sans elles, son interrupteur n'aurait aucun effet. */
  sideHasRules(side: StrategySideKey): boolean {
    return this.store.block()[side]?.signals !== undefined;
  }

  /**
   * Ce qui ferme une position de ce côté, en une phrase — la règle de l'étape 3 bis
   * (`docs/strategies/strategy-model.md`), lue sur le bloc qui serait enregistré, avec la
   * rédaction de l'avis d'ordre manuel (`signalExitOf`).
   */
  closingRule(side: SideSection): string {
    const exit = signalExitOf(
      { name: '', shortname: ADVANCED_RULES_SHORTNAME, ...this.store.block() },
      side.key,
    );
    const position = `a ${side.key} position`;
    return exit
      ? `A signal closes ${position} when ${exit}.`
      : `No signal closes ${position}: only a protection, or closing it yourself.`;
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
    // porterait telles quelles. Les champs fautifs se montrent, plutôt qu'un bouton grisé sans
    // raison, et le message nomme la liste en cause.
    const invalid = [
      ...(this.latents.invalid ? ['latent entries'] : []),
      ...(this.protections.invalid ? ['protections'] : []),
    ];
    if (invalid.length > 0) {
      this.latents.markAllAsTouched();
      this.protections.markAllAsTouched();
      await this.toast(`Not saved — fix the ${invalid.join(' and the ')} marked below.`, 'danger');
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
        await this.toast('Saved as a draft — fix the issues below before it can run.', 'warning');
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
        await this.toast('Saved, but the bot rejected these rules — see below.', 'warning');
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
        await this.toast('Not applied — fix the issues below first.', 'warning');
        return;
      }

      const strategy = pairStrategyOf(envelope, document.block, this.branches().length > 0);
      try {
        const result = await firstValueFrom(this.bot.validateStrategy(strategy));
        if (!result.valid) {
          this.store.setServerIssues(result.issues);
          await this.toast('Not applied — the bot rejected this strategy, see below.', 'warning');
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

  /** `true` si l'anomalie désigne un nœud qu'on sait ouvrir. */
  canReveal(issue: PublicStrategyValidationIssue): boolean {
    return locateIssue(this.store.rules(), issue.path) !== null;
  }

  /**
   * Ouvre le groupe qui contient le nœud visé.
   *
   * On ouvre le groupe et non le nœud lui-même : une anomalie désigne souvent un
   * opérande, et le montrer seul le priverait de ce qui le rend lisible — la
   * condition qui l'entoure. La ligne fautive y est signalée par l'arbre.
   */
  revealIssue(issue: PublicStrategyValidationIssue): void {
    const located = locateIssue(this.store.rules(), issue.path);
    if (located) this.store.focus(located.groupPath);
  }

  cancel(): void {
    if (this.store.focusedPath()) {
      this.store.focus(null);
      return;
    }
    this.modalCtrl.dismiss(null, 'cancel');
  }

  /**
   * Ce qui ferme la modale passe ici (`canDismiss`) : des modifications non enregistrées ne se
   * perdent que sur demande. `confirm` est la fermeture d'un enregistrement, qui n'a rien à perdre.
   */
  async confirmDismiss(role?: string): Promise<boolean> {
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

  private async toast(message: string, color: string): Promise<void> {
    const toast = await this.toastCtrl.create({ message, color, duration: 4000 });
    await toast.present();
  }
}
