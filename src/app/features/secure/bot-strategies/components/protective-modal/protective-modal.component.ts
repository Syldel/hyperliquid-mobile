import { CommonModule } from '@angular/common';
import {
  ChangeDetectorRef,
  Component,
  OnInit,
  computed,
  inject,
  input,
  signal,
} from '@angular/core';
import {
  AbstractControl,
  FormArray,
  FormBuilder,
  FormControl,
  FormGroup,
  ReactiveFormsModule,
  ValidationErrors,
  ValidatorFn,
  Validators,
} from '@angular/forms';
import {
  IonButton,
  IonButtons,
  IonCard,
  IonCardContent,
  IonCardHeader,
  IonChip,
  IonContent,
  IonHeader,
  IonIcon,
  IonInput,
  IonItem,
  IonLabel,
  IonToggle,
  IonNote,
  IonBadge,
  IonProgressBar,
  IonSegment,
  IonSegmentButton,
  IonSelect,
  IonSelectOption,
  IonTitle,
  IonToolbar,
  ModalController,
} from '@ionic/angular/standalone';
import { addIcons } from 'ionicons';
import {
  addOutline,
  checkmarkOutline,
  closeOutline,
  shieldCheckmarkOutline,
  swapHorizontalOutline,
  trashOutline,
  trendingDownOutline,
  trendingUpOutline,
  warningOutline,
} from 'ionicons/icons';

import { TradingPair } from '@models/user.interface';
import {
  adviseProtection,
  DistanceUnit,
  FOLLOW_MODES,
  FollowMode,
  PriceAnchor,
  ProtectionAdvice,
  StrategySideKey,
  TpslType,
} from '@syldel/trading-shared-types';
import { BotService } from '@services/bot.service';
import { AnchorEditorModalComponent } from '../anchor-editor-modal/anchor-editor-modal.component';
import { formatOperand } from '../../../strategies/domain/strategy-format.util';
import {
  CarriedProtectiveFields,
  toProtectiveEntry,
  toProtectiveEntryForm,
  toProtectiveEntries,
  migratedAtrMultiplier,
  type StoredProtectiveEntry,
} from '../../domain/protective-entry-form.util';
import { distanceUnitSuffix } from '../../domain/protective-distance.util';
import {
  hasAnyProtectionBlock,
  SIDE_KEYS,
  SIDE_LABELS,
  sideProtections,
  withSideProtections,
} from '../../domain/strategy-sides.util';

// ─── Result type ──────────────────────────────────────────────────────────────

export interface ProtectiveModalResult {
  pair: TradingPair;
}

// ─── Validator ───────────────────────────────────────────────────────────────

/**
 * Vérifie que la somme des sizePercent pour un type donné (tp|sl) ≤ 100.
 * Appliqué sur le FormArray global.
 *
 * Les entrées désactivées n'y comptent pas : le bot ne les pose pas, elles ne
 * prennent donc aucune part de la position (`hl-protection.service.ts`, depuis
 * le 2026-11-23). Les compter interdirait de garder un jeu de réserve éteint.
 */
function sizePercentSumValidator(type: TpslType): ValidatorFn {
  return (control: AbstractControl): ValidationErrors | null => {
    if (!(control instanceof FormArray)) return null;
    const sum = (control.controls as FormGroup[])
      .filter((g) => g.get('tpsl')?.value === type && g.get('enabled')?.value !== false)
      .reduce((acc, g) => acc + (Number(g.get('sizePercent')?.value) || 0), 0);
    return sum > 100 ? { [`${type}SumExceeds100`]: { sum: Math.round(sum * 10) / 10 } } : null;
  };
}

// ─── Form model ──────────────────────────────────────────────────────────────

/**
 * Une ligne du formulaire. `carried` n'a pas de champ à l'écran : il transporte
 * ce que la modale ne sait pas encore éditer — ancre, mode de suivi, plancher,
 * condition — pour que sauver ne l'efface pas. Voir
 * `domain/protective-entry-form.util.ts`.
 *
 * Le typage n'est pas cosmétique : c'est lui qui permet à `getRawValue()` de
 * rendre exactement `ProtectiveEntryFormValue[]`, donc de supprimer le
 * `as ProtectiveOrderEntry[]` qui affirmait au compilateur ce que l'objet
 * n'avait pas.
 */
type ProtectiveEntryGroup = FormGroup<{
  tpsl: FormControl<TpslType>;
  distanceUnit: FormControl<DistanceUnit>;
  distanceValue: FormControl<number | string>;
  sizePercent: FormControl<number | string>;
  anchor: FormControl<PriceAnchor>;
  followMode: FormControl<FollowMode>;
  boundedByEntry: FormControl<boolean>;
  enabled: FormControl<boolean>;
  carried: FormControl<CarriedProtectiveFields>;
}>;

/**
 * Libellés courts des modes de suivi. Écrits ici, et non servis, parce qu'ils
 * n'expliquent rien : l'explication qui compte est celle d'`adviseProtection`,
 * qui juge la **combinaison** entière et vit dans les types partagés.
 */
const FOLLOW_MODE_LABELS: Record<FollowMode, string> = {
  FIXED: 'Fixed — computed once, at entry',
  TIGHTEN_ONLY: 'Tighten only — may move toward the price',
  WIDEN_ONLY: 'Widen only — may move away from the price',
  FREE: 'Free — follows its anchor both ways',
};

/** Le niveau d'avis, traduit en couleur Ionic. */
const ADVICE_COLORS: Record<ProtectionAdvice['level'], string> = {
  standard: 'success',
  legitimate: 'primary',
  caution: 'warning',
  runaway: 'danger',
};

/**
 * Le plafond de la distance dépend de son unité : 20 ATR est un écart énorme,
 * 20 % ne l'est pas. Le plancher, lui, ne bouge pas — une distance nulle est
 * refusée par la validation partagée (`INVALID_DISTANCE_VALUE`).
 *
 * ⚠️ Lu à la construction du contrôle, donc figé tant que l'unité n'est pas
 * modifiable à l'écran. Il devra suivre le sélecteur d'unité.
 */
const MAX_DISTANCE_BY_UNIT: Record<DistanceUnit, number> = {
  ATR: 20,
  PERCENT: 100,
};

// ─── Component ───────────────────────────────────────────────────────────────

@Component({
  selector: 'app-protective-modal',
  standalone: true,
  imports: [
    CommonModule,
    ReactiveFormsModule,
    IonHeader,
    IonToolbar,
    IonTitle,
    IonButtons,
    IonButton,
    IonContent,
    IonItem,
    IonInput,
    IonSelect,
    IonSelectOption,
    IonIcon,
    IonNote,
    IonCard,
    IonCardContent,
    IonCardHeader,
    IonChip,
    IonProgressBar,
    IonBadge,
    IonLabel,
    IonToggle,
    IonSegment,
    IonSegmentButton,
  ],
  templateUrl: './protective-modal.component.html',
  styleUrls: ['./protective-modal.component.scss'],
})
export class ProtectiveModalComponent implements OnInit {
  private readonly modalCtrl = inject(ModalController);
  private readonly fb = inject(FormBuilder);
  private readonly bot = inject(BotService);
  private readonly cdr = inject(ChangeDetectorRef);

  // ── Input ─────────────────────────────────────────────────────────────────

  readonly pair = input.required<TradingPair>();

  // ── Signals ───────────────────────────────────────────────────────────────

  readonly tpSum = signal(0);
  readonly slSum = signal(0);

  readonly tpProgress = computed(() => Math.min(this.tpSum() / 100, 1));
  readonly slProgress = computed(() => Math.min(this.slSum() / 100, 1));
  readonly tpOver = computed(() => this.tpSum() > 100);
  readonly slOver = computed(() => this.slSum() > 100);
  readonly tpRemaining = computed(() => Math.max(0, 100 - this.tpSum()));
  readonly slRemaining = computed(() => Math.max(0, 100 - this.slSum()));

  // ── Form ──────────────────────────────────────────────────────────────────

  /**
   * Une liste par côté (trading-shared-types 0.36.0) : une position prend les
   * protections de **son** côté. Les deux vivent dans le même formulaire pour
   * qu'enregistrer écrive les deux d'un coup, et que l'invalidité de l'un
   * bloque l'enregistrement même quand l'autre est affiché.
   */
  form!: FormGroup<Record<StrategySideKey, FormArray<ProtectiveEntryGroup>>>;

  /** Le côté affiché. */
  readonly side = signal<StrategySideKey>('long');
  readonly sideKeys = SIDE_KEYS;
  readonly sideLabels = SIDE_LABELS;

  constructor() {
    addIcons({
      addOutline,
      trashOutline,
      warningOutline,
      trendingUpOutline,
      trendingDownOutline,
      closeOutline,
      shieldCheckmarkOutline,
      checkmarkOutline,
      swapHorizontalOutline,
    });
  }

  ngOnInit(): void {
    const strategy = this.pair().strategy;
    const sideArray = (side: StrategySideKey) =>
      this.fb.array(
        sideProtections(strategy, side).map((e) => this.buildEntryGroup(e)),
        [sizePercentSumValidator('tp'), sizePercentSumValidator('sl')],
      );

    this.form = this.fb.group({ long: sideArray('long'), short: sideArray('short') });

    // Ouvrir sur le côté qui a quelque chose à montrer : un short seul
    // configuré ne doit pas s'ouvrir sur une liste vide.
    if (this.form.controls.long.length === 0 && this.form.controls.short.length > 0) {
      this.side.set('short');
    }

    this.refreshSums();
  }

  selectSide(side: StrategySideKey): void {
    this.side.set(side);
    this.refreshSums();
  }

  /** Combien de protections ce côté porte dans le formulaire. */
  sideCount(side: StrategySideKey): number {
    return this.form.controls[side].length;
  }

  /** Le côté a-t-il une faute qui bloque l'enregistrement ? */
  sideInvalid(side: StrategySideKey): boolean {
    return this.form.controls[side].invalid;
  }

  // ── FormArray helpers ─────────────────────────────────────────────────────

  /** Les protections du côté affiché. */
  get entries(): FormArray<ProtectiveEntryGroup> {
    return this.form.controls[this.side()];
  }

  entryGroup(i: number): ProtectiveEntryGroup {
    return this.entries.at(i);
  }

  private buildEntryGroup(entry?: StoredProtectiveEntry): ProtectiveEntryGroup {
    const value = toProtectiveEntryForm(entry);

    return this.fb.nonNullable.group({
      tpsl: [value.tpsl, Validators.required],
      distanceUnit: [value.distanceUnit, Validators.required],
      distanceValue: [
        value.distanceValue,
        [
          Validators.required,
          Validators.min(0.1),
          Validators.max(MAX_DISTANCE_BY_UNIT[value.distanceUnit]),
        ],
      ],
      sizePercent: [
        value.sizePercent,
        [Validators.required, Validators.min(1), Validators.max(100)],
      ],
      anchor: [value.anchor],
      followMode: [value.followMode, Validators.required],
      boundedByEntry: [value.boundedByEntry],
      enabled: [value.enabled],
      // Ce qui reste sans champ à l'écran — condition, drapeaux, champs d'un
      // build plus récent : le formulaire le rend tel quel.
      carried: [value.carried],
    });
  }

  addEntry(type: TpslType): void {
    const remaining = type === 'tp' ? this.tpRemaining() : this.slRemaining();
    this.entries.push(
      this.buildEntryGroup({ tpsl: type, sizePercent: remaining > 0 ? remaining : 50 }),
    );
    this.onEntriesChanged();
  }

  removeEntry(i: number): void {
    this.entries.removeAt(i);
    this.onEntriesChanged();
  }

  onEntriesChanged(): void {
    this.entries.updateValueAndValidity();
    this.refreshSums();
  }

  // ── Sums ──────────────────────────────────────────────────────────────────

  private refreshSums(): void {
    const rows = this.entries.getRawValue();
    const sum = (type: TpslType) =>
      rows
        .filter((row) => row.tpsl === type && row.enabled)
        .reduce((s, row) => s + (Number(row.sizePercent) || 0), 0);
    this.tpSum.set(sum('tp'));
    this.slSum.set(sum('sl'));
  }

  // ── Template helpers ──────────────────────────────────────────────────────

  /** L'entrée est-elle posée par le bot ? Une entrée désactivée reste au formulaire, sans effet. */
  isEnabled(i: number): boolean {
    return this.entryGroup(i).controls.enabled.value;
  }

  isTp(i: number): boolean {
    return this.entryGroup(i).get('tpsl')?.value === 'tp';
  }

  distanceValue(i: number): number | null {
    const v = this.entryGroup(i).controls.distanceValue.value;
    return v != null && !isNaN(Number(v)) ? Number(v) : null;
  }

  readonly followModes = FOLLOW_MODES;
  readonly distanceUnits = this.bot.distanceUnits();

  /** Ce que l'ancre désigne, en une ligne lisible. */
  anchorLabel(i: number): string {
    const anchor = this.entryGroup(i).controls.anchor.value;

    switch (anchor.source) {
      case 'ENTRY':
        return 'Entry price';
      case 'MARKET':
        return 'Market price';
      case 'EXPRESSION':
        return formatOperand(anchor.expression);
    }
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
    // aucune. Les sommes écrivent bien des signaux, mais changer d'ancre ne les
    // change pas : l'ancienne ancre restait donc affichée jusqu'à la prochaine
    // interaction.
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
   * décide. Depuis trading-shared-types 0.36.0 la modale connaît ce sens — le
   * côté affiché. Avant, elle montrait toujours le cas d'un long, et l'onglet
   * Short affichait un stop « sous l'ancre » (vu à 360 px le 2026-11-23).
   */
  isAbove(i: number): boolean {
    return this.side() === 'long' ? this.isTp(i) : !this.isTp(i);
  }

  /**
   * Ce que la distance multiplie, tel qu'il s'affiche à côté du nombre.
   *
   * Le sélecteur propose les unités **servies par le catalogue** : il peut donc
   * en porter une que ce paquet ignore, et le ternaire qui vivait ici la
   * nommait `× ATR`. Voir `protective-distance.util.ts`.
   */
  distanceUnitLabel(i: number): string {
    return distanceUnitSuffix(this.entryGroup(i).controls.distanceUnit.value);
  }

  /**
   * Combien d'entrées arrivent sous le champ retiré `atrMultiplier`.
   *
   * La migration est explicite, donc elle s'annonce : l'utilisateur doit savoir
   * que la valeur affichée vient d'un ancien champ, et qu'enregistrer la
   * réécrira sous le nouveau. Sans cette ligne, la conversion serait exacte et
   * silencieuse — ce que ce dépôt refuse autant qu'une perte.
   */
  readonly legacyAtrCount = computed(
    () =>
      sideProtections(this.pair().strategy, this.side()).filter(
        (entry) => migratedAtrMultiplier(entry) !== null,
      ).length,
  );

  hasExistingStrategy(): boolean {
    return hasAnyProtectionBlock(this.pair().strategy);
  }

  // ── Actions ───────────────────────────────────────────────────────────────

  dismiss(): void {
    this.modalCtrl.dismiss(null, 'cancel');
  }

  save(): void {
    if (this.form.invalid) return;

    const currentStrategy = this.pair().strategy;
    if (!currentStrategy) return;

    // Un côté sans protection et qui n'en avait pas reste sans bloc : écrire
    // une liste vide n'est pas neutre pour le bot, qui synchronise alors avec
    // zéro entrée (voir `withSideProtections`). Un côté vidé à l'écran, lui,
    // s'écrit vide : c'est ce que l'utilisateur a demandé.
    let strategy = currentStrategy;
    for (const side of SIDE_KEYS) {
      const entries = toProtectiveEntries(this.form.controls[side].getRawValue());
      const hadBlock = currentStrategy[side]?.protective !== undefined;
      strategy = withSideProtections(
        strategy,
        side,
        entries.length > 0 || hadBlock ? entries : undefined,
      );
    }

    const updatedPair: TradingPair = { ...this.pair(), strategy };

    this.modalCtrl.dismiss({ pair: updatedPair } satisfies ProtectiveModalResult, 'confirm');
  }

  clearStrategy(): void {
    const currentStrategy = this.pair().strategy;
    if (!currentStrategy) return;

    const strategy = SIDE_KEYS.reduce(
      (acc, side) => withSideProtections(acc, side, undefined),
      currentStrategy,
    );
    const updatedPair: TradingPair = { ...this.pair(), strategy };
    this.modalCtrl.dismiss({ pair: updatedPair } satisfies ProtectiveModalResult, 'confirm');
  }
}
