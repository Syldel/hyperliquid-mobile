import { DecimalPipe } from '@angular/common';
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
import type { PriceAnchor, StrategySideKey } from '@syldel/trading-shared-types';
import { addIcons } from 'ionicons';
import {
  addOutline,
  createOutline,
  enterOutline,
  filterOutline,
  trashOutline,
  warningOutline,
} from 'ionicons/icons';
import { formatOperand } from '../../../strategies/domain/strategy-format.util';
import { activeLatentShare } from '../../domain/latent-entry-form.util';
import { distanceUnitSuffix } from '../../domain/protective-distance.util';
import { AnchorEditorModalComponent } from '../anchor-editor-modal/anchor-editor-modal.component';
import {
  latentEntryGroup,
  maxDistanceFor,
  MAX_SIDE_LATENT_PERCENT,
  type LatentEntryGroup,
  type LatentList,
} from './latent-list.form';

/**
 * Les entrées latentes d'**un** côté : des ordres limite posés d'avance au carnet tant que la
 * paire est à plat, dont le remplissage ouvre une position (étape 4c).
 *
 * Ce qui s'édite : l'ancre, la distance, la taille et l'interrupteur. La `condition` et le type
 * d'ordre voyagent sans champ (voir `latent-entry-form.util.ts`) ; la carte dit qu'ils sont là.
 *
 * Même contrat que `ProtectionListEditorComponent` : le `FormArray` appartient à l'appelant, ce
 * composant le modifie en place et le signale par `changed`.
 */
@Component({
  selector: 'app-latent-list-editor',
  standalone: true,
  imports: [
    DecimalPipe,
    ReactiveFormsModule,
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
  templateUrl: './latent-list-editor.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  styleUrls: ['./latent-list-editor.component.scss'],
})
export class LatentListEditorComponent {
  private readonly modalCtrl = inject(ModalController);
  private readonly bot = inject(BotService);
  private readonly cdr = inject(ChangeDetectorRef);

  readonly entries = input.required<LatentList>();
  /** Le côté de la position que le latent ouvre : un achat se pose sous l'ancre, une vente au-dessus. */
  readonly side = input.required<StrategySideKey>();

  readonly changed = output<void>();

  /** Le `FormArray` n'est pas un signal : voir le même compteur dans l'éditeur de protections. */
  private readonly revision = signal(0);

  /** La part de l'allocation que les latents actifs engagent ensemble. */
  readonly share = computed(() => {
    this.revision();
    return activeLatentShare(this.entries().getRawValue());
  });
  readonly shareOver = computed(() => this.share() > MAX_SIDE_LATENT_PERCENT);
  readonly shareProgress = computed(() => Math.min(this.share() / MAX_SIDE_LATENT_PERCENT, 1));
  readonly shareRemaining = computed(() => Math.max(0, MAX_SIDE_LATENT_PERCENT - this.share()));

  readonly distanceUnits = this.bot.distanceUnits();

  constructor() {
    addIcons({
      addOutline,
      createOutline,
      enterOutline,
      filterOutline,
      trashOutline,
      warningOutline,
    });
  }

  entryGroup(i: number): LatentEntryGroup {
    return this.entries().at(i);
  }

  /** Un latent neuf prend ce qui reste de l'allocation : le bouton est éteint quand il n'en reste rien. */
  addEntry(): void {
    this.entries().push(latentEntryGroup({ sizePercent: this.shareRemaining() }));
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

  isEnabled(i: number): boolean {
    return this.entryGroup(i).controls.enabled.value;
  }

  isLong(): boolean {
    return this.side() === 'long';
  }

  /** Le type rangé, quand ce n'est pas `limit` : le bot le refuse, et la carte le dit. */
  unsupportedOrderType(i: number): string | null {
    const orderType = this.entryGroup(i).controls.carried.value.orderType;
    return orderType === 'limit' ? null : String(orderType);
  }

  /** Une condition rangée : gardée telle quelle, pas encore éditable ici. */
  hasCondition(i: number): boolean {
    return this.entryGroup(i).controls.carried.value.condition !== undefined;
  }

  distanceValue(i: number): number | null {
    const v = this.entryGroup(i).controls.distanceValue.value;
    return v !== '' && v != null && !isNaN(Number(v)) ? Number(v) : null;
  }

  anchorLabel(i: number): string {
    const anchor = this.entryGroup(i).controls.anchor.value;

    switch (anchor.source) {
      case 'ENTRY':
        // Sans position, le bot prend le prix courant (`resolveAnchorPrice`) ; l'éditeur d'ancre
        // ne propose pas cette source pour un latent.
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
        context: () => 'latent' as const,
      },
    });

    await modal.present();

    const { data, role } = await modal.onDidDismiss<PriceAnchor>();
    if (role !== 'confirm' || !data) return;

    control.setValue(data);
    this.onEntriesChanged();
    // Zoneless : rien ne repeint au retour d'une modale. Voir l'éditeur de protections.
    this.cdr.markForCheck();
  }

  distanceUnitDescription(i: number): string | null {
    const unit = this.entryGroup(i).controls.distanceUnit.value;
    return this.distanceUnits.find((u) => u.value === unit)?.description ?? null;
  }

  maxDistance(i: number): number {
    return maxDistanceFor(this.entryGroup(i).controls.distanceUnit.value);
  }

  distanceUnitLabel(i: number): string {
    return distanceUnitSuffix(this.entryGroup(i).controls.distanceUnit.value);
  }
}
