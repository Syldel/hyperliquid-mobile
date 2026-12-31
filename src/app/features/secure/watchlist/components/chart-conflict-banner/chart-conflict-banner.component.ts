import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';
import { IonButton } from '@ionic/angular/standalone';
import { NoticeComponent } from '@shared/components/notice/notice.component';
import type { ChartSide } from '../../utils/chart-merge.util';

/**
 * ============================================================================
 * Le conflit d'un chart, posé sur ce chart (étape 5e, 2026-12-22).
 *
 * Le même champ a changé ici et sur un autre appareil : la fusion ne choisit pas, et le chart n'est
 * pas envoyé tant que l'utilisateur ne l'a pas fait. Chaque conflit est nommé avec ses deux valeurs ;
 * **un seul choix pour le chart**, qui ne porte que sur eux (`docs/watchlist/account-sync.md`,
 * « Un vrai conflit attend l'utilisateur »).
 *
 * Les deux boutons ont le même poids : aucune règle ne sait quel côté est le plus récent, donc
 * l'écran n'en suggère aucun. Il dit en revanche ce que le chart montre en attendant.
 * ============================================================================
 */
@Component({
  selector: 'app-chart-conflict-banner',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [IonButton, NoticeComponent],
  templateUrl: './chart-conflict-banner.component.html',
  styleUrl: './chart-conflict-banner.component.scss',
})
export class ChartConflictBannerComponent {
  /** Une phrase par conflit, avec ses deux valeurs (`conflictLinesOf`). */
  readonly conflicts = input.required<readonly string[]>();
  /** Le choix s'écrit : un second appui n'a rien à ajouter. */
  readonly busy = input(false);

  readonly keep = output<ChartSide>();
}
