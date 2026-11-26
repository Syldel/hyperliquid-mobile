import { LowerCasePipe } from '@angular/common';
import {
  ChangeDetectorRef,
  Component,
  OnInit,
  computed,
  inject,
  input,
  signal,
} from '@angular/core';
import { FormGroup, ReactiveFormsModule } from '@angular/forms';
import {
  IonButton,
  IonButtons,
  IonChip,
  IonContent,
  IonHeader,
  IonIcon,
  IonLabel,
  IonSegment,
  IonSegmentButton,
  IonTitle,
  IonToolbar,
  ModalController,
} from '@ionic/angular/standalone';
import { addIcons } from 'ionicons';
import {
  checkmarkOutline,
  closeOutline,
  shieldCheckmarkOutline,
  trashOutline,
  warningOutline,
} from 'ionicons/icons';

import { TradingPair } from '@models/user.interface';
import type { StrategySideKey } from '@syldel/trading-shared-types';
import { migratedAtrMultiplier } from '../../domain/protective-entry-form.util';
import {
  hasAnyProtectionBlock,
  SIDE_KEYS,
  SIDE_LABELS,
  sideProtections,
  withSideProtections,
} from '../../domain/strategy-sides.util';
import { ProtectionListEditorComponent } from '../protection-list-editor/protection-list-editor.component';
import {
  protectionList,
  protectionListValue,
  type ProtectionList,
} from '../protection-list-editor/protection-list.form';

// ─── Result type ──────────────────────────────────────────────────────────────

export interface ProtectiveModalResult {
  pair: TradingPair;
}

// ─── Component ───────────────────────────────────────────────────────────────

/**
 * Les protections d'une paire, côté par côté. La liste d'un côté — répartition,
 * cartes, ajout — est `ProtectionListEditorComponent`, partagé avec le builder
 * depuis l'étape 4b ; la modale ne garde que le choix du côté, l'enregistrement
 * sur la paire et le retrait de tout. Elle disparaîtra à l'étape 4d, quand Bot
 * Strategies ouvrira le builder sur la copie de la paire.
 */
@Component({
  selector: 'app-protective-modal',
  standalone: true,
  imports: [
    LowerCasePipe,
    ReactiveFormsModule,
    IonHeader,
    IonToolbar,
    IonTitle,
    IonButtons,
    IonButton,
    IonContent,
    IonIcon,
    IonChip,
    IonLabel,
    IonSegment,
    IonSegmentButton,
    ProtectionListEditorComponent,
  ],
  templateUrl: './protective-modal.component.html',
  styleUrls: ['./protective-modal.component.scss'],
})
export class ProtectiveModalComponent implements OnInit {
  private readonly modalCtrl = inject(ModalController);
  private readonly cdr = inject(ChangeDetectorRef);

  // ── Input ─────────────────────────────────────────────────────────────────

  readonly pair = input.required<TradingPair>();

  // ── Form ──────────────────────────────────────────────────────────────────

  /**
   * Une liste par côté (trading-shared-types 0.36.0) : une position prend les
   * protections de **son** côté. Les deux vivent dans le même formulaire pour
   * qu'enregistrer écrive les deux d'un coup, et que l'invalidité de l'un
   * bloque l'enregistrement même quand l'autre est affiché.
   */
  form!: FormGroup<Record<StrategySideKey, ProtectionList>>;

  /** Le côté affiché. */
  readonly side = signal<StrategySideKey>('long');
  readonly sideKeys = SIDE_KEYS;
  readonly sideLabels = SIDE_LABELS;

  constructor() {
    addIcons({
      trashOutline,
      warningOutline,
      closeOutline,
      shieldCheckmarkOutline,
      checkmarkOutline,
    });
  }

  ngOnInit(): void {
    const strategy = this.pair().strategy;
    this.form = new FormGroup({
      long: protectionList(sideProtections(strategy, 'long')),
      short: protectionList(sideProtections(strategy, 'short')),
    });

    // Ouvrir sur le côté qui a quelque chose à montrer : un short seul
    // configuré ne doit pas s'ouvrir sur une liste vide.
    if (this.form.controls.long.length === 0 && this.form.controls.short.length > 0) {
      this.side.set('short');
    }
  }

  selectSide(side: StrategySideKey): void {
    this.side.set(side);
  }

  /** Combien de protections ce côté porte dans le formulaire. */
  sideCount(side: StrategySideKey): number {
    return this.form.controls[side].length;
  }

  /** Le côté a-t-il une faute qui bloque l'enregistrement ? */
  sideInvalid(side: StrategySideKey): boolean {
    return this.form.controls[side].invalid;
  }

  /** Les protections du côté affiché. */
  get entries(): ProtectionList {
    return this.form.controls[this.side()];
  }

  /**
   * La liste vient de changer : le compte et l'alerte de chaque onglet se
   * relisent sur le formulaire. Explicite, l'app étant zoneless.
   */
  onEntriesChanged(): void {
    this.cdr.markForCheck();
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
      const entries = protectionListValue(this.form.controls[side]);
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
