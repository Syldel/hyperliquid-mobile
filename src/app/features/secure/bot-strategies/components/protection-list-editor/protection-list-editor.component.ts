import { DecimalPipe, UpperCasePipe } from '@angular/common';
import {
  ChangeDetectorRef,
  Component,
  computed,
  inject,
  input,
  output,
  signal,
  ChangeDetectionStrategy,
} from '@angular/core';
import { ReactiveFormsModule } from '@angular/forms';
import {
  IonBadge,
  IonButton,
  IonCard,
  IonCardContent,
  IonCardHeader,
  IonChip,
  IonIcon,
  IonInput,
  IonItem,
  IonLabel,
  IonNote,
  IonProgressBar,
  IonSelect,
  IonSelectOption,
  IonToggle,
  ModalController,
} from '@ionic/angular/standalone';
import { BotService } from '@services/bot.service';
import {
  adviseProtection,
  FOLLOW_MODES,
  type FollowMode,
  type PriceAnchor,
  type ProtectionAdvice,
  type StrategySideKey,
  type TpslType,
} from '@syldel/trading-shared-types';
import { addIcons } from 'ionicons';
import {
  addOutline,
  createOutline,
  shieldCheckmarkOutline,
  swapHorizontalOutline,
  trashOutline,
  trendingDownOutline,
  trendingUpOutline,
  warningOutline,
} from 'ionicons/icons';
import { anchorLabel, FOLLOW_MODE_LABELS } from '../../domain/order-entry-wording.util';
import { distanceUnitSuffix } from '../../domain/protective-distance.util';
import { hasCondition } from '../../domain/order-entry-shares.util';
import { protectionShares, toProtectiveEntry } from '../../domain/protective-entry-form.util';
import { AnchorEditorModalComponent } from '../anchor-editor-modal/anchor-editor-modal.component';
import {
  protectiveEntryGroup,
  type ProtectionList,
  type ProtectiveEntryGroup,
} from './protection-list.form';

/** Les deux types de protections, dans l'ordre de l'écran. */
const GROUPS = [
  {
    type: 'tp',
    label: 'Take Profit',
    icon: 'trending-up-outline',
    barColor: 'success',
    buttonColor: 'success',
  },
  {
    type: 'sl',
    label: 'Stop Loss',
    icon: 'trending-down-outline',
    barColor: 'warning',
    buttonColor: 'danger',
  },
] as const satisfies readonly { type: TpslType; [key: string]: string }[];

/** Le niveau d'avis, traduit en couleur Ionic. */
const ADVICE_COLORS: Record<ProtectionAdvice['level'], string> = {
  standard: 'success',
  legitimate: 'primary',
  caution: 'warning',
  runaway: 'danger',
};

/**
 * Les protections d'**un** côté : leur répartition, leurs cartes, l'ajout d'un TP
 * ou d'un SL.
 *
 * Sorti de la modale Protective à l'étape 4b, pour que le builder édite les
 * protections d'un bloc avec les mêmes champs, les mêmes bornes et le même avis
 * que la modale d'une paire, au lieu d'un second éditeur qui finirait par
 * diverger. La modale le retirera à l'étape 4d.
 *
 * Le `FormArray` appartient à l'appelant : c'est lui qui juge la validité des
 * deux côtés à la fois et qui écrit le résultat. Ce composant le modifie en
 * place et le signale par `changed`.
 */
@Component({
  selector: 'app-protection-list-editor',
  standalone: true,
  imports: [
    DecimalPipe,
    UpperCasePipe,
    ReactiveFormsModule,
    IonBadge,
    IonButton,
    IonCard,
    IonCardContent,
    IonCardHeader,
    IonChip,
    IonIcon,
    IonInput,
    IonItem,
    IonLabel,
    IonNote,
    IonProgressBar,
    IonSelect,
    IonSelectOption,
    IonToggle,
  ],
  templateUrl: './protection-list-editor.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  styleUrls: ['./protection-list-editor.component.scss'],
})
export class ProtectionListEditorComponent {
  private readonly modalCtrl = inject(ModalController);
  private readonly bot = inject(BotService);
  private readonly cdr = inject(ChangeDetectorRef);

  readonly entries = input.required<ProtectionList>();
  /** Le côté de la position protégée : il décide si une protection se pose au-dessus ou au-dessous. */
  readonly side = input.required<StrategySideKey>();
  /** Combien de ces protections arrivent sous le champ retiré `atrMultiplier` (voir la modale). */
  readonly legacyAtrCount = input(0);

  /** Une ligne ajoutée, retirée ou modifiée. */
  readonly changed = output<void>();

  /**
   * Le `FormArray` n'est pas un signal : chaque modification passe par
   * `onEntriesChanged`, qui incrémente ce compteur pour que les sommes se
   * recalculent. Changer de liste (de côté) les recalcule aussi, l'entrée étant
   * un signal.
   */
  private readonly revision = signal(0);

  /** La répartition de la position, par type : ce que montrent les barres et ce que disent les avis. */
  readonly groups = computed(() => {
    this.revision();
    const rows = this.entries().getRawValue();
    return GROUPS.map((group) => {
      const { always, conditional } = protectionShares(rows, group.type);
      const total = always + conditional;
      return {
        ...group,
        always,
        conditional,
        total,
        free: Math.max(0, 100 - always),
        over: always > 100,
        /** Dépasse 100 % seulement si des conditions sont vraies ensemble : dit, jamais refusé. */
        mayExceed: always <= 100 && total > 100,
        progress: Math.min(total / 100, 1),
      };
    });
  });

  readonly followModes = FOLLOW_MODES;
  readonly distanceUnits = this.bot.distanceUnits();

  constructor() {
    addIcons({
      addOutline,
      createOutline,
      shieldCheckmarkOutline,
      swapHorizontalOutline,
      trashOutline,
      trendingDownOutline,
      trendingUpOutline,
      warningOutline,
    });
  }

  entryGroup(i: number): ProtectiveEntryGroup {
    return this.entries().at(i);
  }

  addEntry(type: TpslType): void {
    const free = this.groups().find((group) => group.type === type)?.free ?? 0;
    this.entries().push(protectiveEntryGroup({ tpsl: type, sizePercent: free > 0 ? free : 50 }));
    this.onEntriesChanged();
  }

  removeEntry(i: number): void {
    this.entries().removeAt(i);
    this.onEntriesChanged();
  }

  onEntriesChanged(): void {
    this.entries().updateValueAndValidity();
    this.revision.update((n) => n + 1);
    this.changed.emit();
  }

  // ── Template helpers ──────────────────────────────────────────────────────

  /** L'entrée est-elle posée par le bot ? Une entrée désactivée reste au formulaire, sans effet. */
  isEnabled(i: number): boolean {
    return this.entryGroup(i).controls.enabled.value;
  }

  /** L'éditeur ne montre pas la condition d'une protection, mais il la dit. */
  isConditional(i: number): boolean {
    return hasCondition(this.entryGroup(i).getRawValue());
  }

  isTp(i: number): boolean {
    return this.entryGroup(i).controls.tpsl.value === 'tp';
  }

  distanceValue(i: number): number | null {
    const v = this.entryGroup(i).controls.distanceValue.value;
    return v != null && !isNaN(Number(v)) ? Number(v) : null;
  }

  /** Ce que l'ancre désigne, en une ligne lisible. */
  anchorLabel(i: number): string {
    return anchorLabel(this.entryGroup(i).controls.anchor.value);
  }

  async openAnchorEditor(i: number): Promise<void> {
    const control = this.entryGroup(i).controls.anchor;

    const modal = await this.modalCtrl.create({
      component: AnchorEditorModalComponent,
      componentProps: {
        initialAnchor: () => control.value,
        context: () => 'protective' as const,
      },
    });

    await modal.present();

    const { data, role } = await modal.onDidDismiss<PriceAnchor>();
    if (role !== 'confirm' || !data) return;

    control.setValue(data);
    this.onEntriesChanged();

    // ⚠️ `markForCheck` est indispensable, et pas une précaution : cette app est
    // **zoneless** (Angular 21, `zone.js` n'est même pas une dépendance). Rien
    // ne repeint tout seul — seuls un signal ou une notification explicite le
    // font. Les autres champs s'en sortent par leurs liaisons d'évènement
    // (`ionInput`, `ionChange`) ; ce chemin-ci revient d'une modale et n'en a
    // aucune. Changer d'ancre ne change pas les sommes : l'ancienne ancre
    // restait donc affichée jusqu'à la prochaine interaction.
    this.cdr.markForCheck();
  }

  /**
   * Ce que cette configuration fait réellement, jugé par les types partagés.
   *
   * Le verdict n'est pas recalculé ici : `adviseProtection` est la même
   * fonction que celle dont le bot journalise la sortie. Deux jugements écrits
   * séparément dériveraient.
   */
  advice(i: number): ProtectionAdvice | null {
    return adviseProtection(toProtectiveEntry(this.entryGroup(i).getRawValue()));
  }

  adviceColor(i: number): string {
    const advice = this.advice(i);
    return advice ? ADVICE_COLORS[advice.level] : 'medium';
  }

  followModeLabel(mode: FollowMode): string {
    return FOLLOW_MODE_LABELS[mode];
  }

  /** La phrase du bot sur l'unité choisie, jamais une reformulation locale. */
  distanceUnitDescription(i: number): string | null {
    const unit = this.entryGroup(i).controls.distanceUnit.value;
    return this.distanceUnits.find((u) => u.value === unit)?.description ?? null;
  }

  /**
   * De quel côté de son ancre la protection se pose.
   *
   * Lu comme le bot le lit : c'est le couple (TP ou SL, sens du trade) qui
   * décide. Avant trading-shared-types 0.36.0, la modale montrait toujours le
   * cas d'un long, et l'onglet Short affichait un stop « sous l'ancre » (vu à
   * 360 px le 2026-11-23).
   */
  isAbove(i: number): boolean {
    return this.side() === 'long' ? this.isTp(i) : !this.isTp(i);
  }

  /**
   * Ce que la distance multiplie, tel qu'il s'affiche à côté du nombre.
   *
   * Le sélecteur propose les unités **servies par le catalogue** : il peut donc
   * en porter une que ce paquet ignore. Voir `protective-distance.util.ts`.
   */
  distanceUnitLabel(i: number): string {
    return distanceUnitSuffix(this.entryGroup(i).controls.distanceUnit.value);
  }
}
