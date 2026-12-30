import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import {
  shareBarLayout,
  type OrderBarTone,
  type ShareOrder,
} from '../../domain/side-overview.util';

/**
 * Ce que des ordres prennent ensemble, un segment par ordre : plein, le bot le pose toujours ;
 * hachuré, seulement tant que sa condition est vraie. Un trait marque les 100 % quand le total les
 * dépasse.
 *
 * Un dessin seul, caché des lecteurs d'écran : l'appelant écrit à côté ce qu'il montre
 * (`OrderBar.shares`).
 */
@Component({
  selector: 'app-order-share-bar',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @for (segment of layout().segments; track $index) {
      <span
        class="segment"
        [class.segment--conditional]="segment.conditional"
        [class.segment--dimmed]="highlighted() !== null && highlighted() !== $index"
        [style.flex-grow]="segment.grow"
      ></span>
    }
    @if (layout().free > 0) {
      <span class="free" [style.flex-grow]="layout().free"></span>
    }
    @if (layout().limitAt !== null) {
      <span class="limit" [style.inset-inline-start.%]="layout().limitAt"></span>
    }
  `,
  styleUrl: './order-share-bar.component.scss',
  host: { 'aria-hidden': 'true', '[class]': "tone() ? 'tone--' + tone() : ''" },
})
export class OrderShareBarComponent {
  readonly orders = input.required<readonly ShareOrder[]>();
  /** Gris sans elle, pour une légende. */
  readonly tone = input<OrderBarTone>();
  /** L'ordre dont on ouvre la fiche : les autres s'atténuent. `null` : aucun ne se détache. */
  readonly highlighted = input<number | null>(null);

  readonly layout = computed(() => shareBarLayout(this.orders()));
}
