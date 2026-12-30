import {
  ChangeDetectionStrategy,
  ChangeDetectorRef,
  Component,
  computed,
  inject,
  input,
  output,
} from '@angular/core';
import { ReactiveFormsModule } from '@angular/forms';
import {
  IonBadge,
  IonIcon,
  IonInput,
  IonItem,
  IonLabel,
  IonNote,
  IonSelect,
  IonSelectOption,
  IonToggle,
  ModalController,
} from '@ionic/angular/standalone';
import { BotService } from '@services/bot.service';
import {
  adviseProtection,
  FOLLOW_MODES,
  type PriceAnchor,
  type ProtectionAdvice,
  type RuleNode,
  type StrategySideKey,
} from '@syldel/trading-shared-types';
import { addIcons } from 'ionicons';
import { createOutline } from 'ionicons/icons';
import { formatRuleNode } from '../../../strategies/domain/strategy-format.util';
import {
  anchorLabel,
  FOLLOW_MODE_LABELS,
  isLatentAbove,
  isProtectionAbove,
} from '../../domain/order-entry-wording.util';
import { toProtectiveEntry } from '../../domain/protective-entry-form.util';
import { distanceUnitSuffix } from '../../domain/protective-distance.util';
import { AnchorEditorModalComponent } from '../anchor-editor-modal/anchor-editor-modal.component';
import type { LatentEntryGroup } from './latent-list.form';
import { MIN_DISTANCE, orderFieldProblems, type OrderFieldProblem } from './order-entry.form';
import type { ProtectiveEntryGroup } from './protection-list.form';

/** Le niveau d'avis, traduit en couleur Ionic. */
const ADVICE_COLORS: Record<ProtectionAdvice['level'], string> = {
  standard: 'success',
  legitimate: 'primary',
  caution: 'warning',
  runaway: 'danger',
};

/**
 * La fiche d'**un** ordre d'un côté : un latent (un ordre limite posé à plat, dont le remplissage
 * ouvre une position) ou une protection (un TP ou un SL).
 *
 * Une seule fiche pour les deux : même ancre, même distance, même taille, même interrupteur. Une
 * protection y ajoute ce qu'elle peut faire une fois posée, et l'avis des types partagés. Jusqu'au
 * 2026-12-30, deux éditeurs de liste dépliaient tous les ordres l'un sous l'autre : dix ordres
 * faisaient neuf écrans de téléphone.
 *
 * Le `FormGroup` appartient à l'appelant : ce composant le modifie en place et le signale par
 * `changed`.
 */
@Component({
  selector: 'app-order-editor',
  standalone: true,
  imports: [
    ReactiveFormsModule,
    IonBadge,
    IonIcon,
    IonInput,
    IonItem,
    IonLabel,
    IonNote,
    IonSelect,
    IonSelectOption,
    IonToggle,
  ],
  templateUrl: './order-editor.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  styleUrl: './order-editor.component.scss',
})
export class OrderEditorComponent {
  private readonly modalCtrl = inject(ModalController);
  private readonly bot = inject(BotService);
  private readonly cdr = inject(ChangeDetectorRef);

  readonly order = input.required<LatentEntryGroup | ProtectiveEntryGroup>();
  /** Le côté de la position, ouverte ou protégée : il décide si l'ordre se pose au-dessus ou au-dessous. */
  readonly side = input.required<StrategySideKey>();

  readonly changed = output<void>();

  /** La protection, ou `null` pour un latent. */
  readonly protection = computed(() => {
    const order = this.order();
    return isProtection(order) ? order : null;
  });

  readonly followModes = FOLLOW_MODES.map((value) => ({ value, label: FOLLOW_MODE_LABELS[value] }));
  readonly distanceUnits = this.bot.distanceUnits();
  readonly minDistance = MIN_DISTANCE;

  constructor() {
    addIcons({ createOutline });
  }

  // Les contrôles d'un formulaire ne sont pas des signaux : ce qui suit se relit à chaque rendu, et
  // chaque champ réveille le composant par sa liaison d'évènement.

  /** Le type rangé, quand ce n'est pas `limit` : le bot le refuse, et la fiche le dit. */
  unsupportedOrderType(): string | null {
    const order = this.order();
    if (isProtection(order)) return null;
    const orderType: string = order.controls.carried.value.orderType;
    return orderType === 'limit' ? null : orderType;
  }

  /** La condition gardée telle quelle : pas encore éditable ici. */
  conditionLabel(): string | null {
    const condition = (this.order().controls.carried.value as { condition?: RuleNode }).condition;
    return condition
      ? formatRuleNode(condition, {
          maxDepth: Infinity,
          grammar: this.bot.ruleBuilderGrammar() ?? undefined,
        })
      : null;
  }

  anchorLabel(): string {
    return anchorLabel(this.order().controls.anchor.value);
  }

  /** « Entry price + 0.5×ATR », ou `null` tant que la distance n'est pas un nombre. */
  priceLabel(): string | null {
    const { distanceValue, distanceUnit } = this.order().controls;
    const value = distanceValue.value;
    if (value === '' || value === null || Number.isNaN(Number(value))) return null;
    const sign = this.isAbove() ? '+' : '−';
    return `${this.anchorLabel()} ${sign} ${Number(value)}${distanceUnitSuffix(distanceUnit.value)}`;
  }

  isAbove(): boolean {
    const protection = this.protection();
    return protection
      ? isProtectionAbove({ tpsl: protection.controls.tpsl.value }, this.side())
      : isLatentAbove(this.side());
  }

  /** La phrase du bot sur l'unité choisie, jamais une reformulation locale. */
  distanceUnitDescription(): string | null {
    const unit = this.order().controls.distanceUnit.value;
    return this.distanceUnits.find((u) => u.value === unit)?.description ?? null;
  }

  /** Ce que le champ refuse, une fois quitté : pas pendant la frappe. */
  problem(field: OrderFieldProblem['field']): string | null {
    const { controls } = this.order();
    if (!controls[field].touched) return null;
    return orderFieldProblems(controls).find((problem) => problem.field === field)?.message ?? null;
  }

  /**
   * Ce que cette configuration fait réellement, jugé par les types partagés.
   *
   * Le verdict n'est pas recalculé ici : `adviseProtection` est la même
   * fonction que celle dont le bot journalise la sortie. Deux jugements écrits
   * séparément dériveraient.
   */
  advice(): (ProtectionAdvice & { color: string }) | null {
    const protection = this.protection();
    const advice = protection && adviseProtection(toProtectiveEntry(protection.getRawValue()));
    return advice ? { ...advice, color: ADVICE_COLORS[advice.level] } : null;
  }

  async openAnchorEditor(): Promise<void> {
    const control = this.order().controls.anchor;
    const context = this.protection() ? ('protective' as const) : ('latent' as const);

    const modal = await this.modalCtrl.create({
      component: AnchorEditorModalComponent,
      componentProps: { initialAnchor: () => control.value, context: () => context },
    });

    await modal.present();

    const { data, role } = await modal.onDidDismiss<PriceAnchor>();
    if (role !== 'confirm' || !data) return;

    control.setValue(data);
    this.changed.emit();

    // ⚠️ `markForCheck` est indispensable, et pas une précaution : cette app est
    // **zoneless**. Rien ne repeint tout seul — seuls un signal ou une
    // notification explicite le font. Les autres champs s'en sortent par leurs
    // liaisons d'évènement (`ionInput`, `ionChange`) ; ce chemin-ci revient
    // d'une modale et n'en a aucune : l'ancienne ancre restait affichée jusqu'à
    // la prochaine interaction.
    this.cdr.markForCheck();
  }
}

function isProtection(
  order: LatentEntryGroup | ProtectiveEntryGroup,
): order is ProtectiveEntryGroup {
  return 'tpsl' in order.controls;
}
