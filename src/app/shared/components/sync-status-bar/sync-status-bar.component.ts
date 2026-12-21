import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';
import { IonButton, IonIcon } from '@ionic/angular/standalone';
import { addIcons } from 'ionicons';
import { timeOutline } from 'ionicons/icons';

/**
 * ============================================================================
 * La ligne d'état d'une synchronisation avec le compte : une phrase et, au plus, un geste.
 *
 * Sortie de la page des stratégies à l'étape 5e (2026-12-21) pour servir aussi la watchlist, qui ne
 * la montre que lorsqu'il faut agir. Elle se pose dans l'emplacement `filters` d'un
 * `app-refreshable-layout`, qui la garde visible au défilement.
 * ============================================================================
 */
@Component({
  selector: 'app-sync-status-bar',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [IonButton, IonIcon],
  templateUrl: './sync-status-bar.component.html',
  styleUrl: './sync-status-bar.component.scss',
  host: { '[attr.data-tone]': 'tone()' },
})
export class SyncStatusBarComponent {
  readonly text = input.required<string>();
  readonly tone = input<'neutral' | 'warning' | 'danger'>('neutral');
  /** Le libellé du geste proposé, ou `null` pour n'en proposer aucun. */
  readonly actionLabel = input<string | null>(null);
  /** Le bouton du journal : la watchlist l'a déjà dans l'en-tête. */
  readonly showLog = input(true);

  readonly act = output<void>();
  readonly openLog = output<void>();

  constructor() {
    addIcons({ timeOutline });
  }
}
