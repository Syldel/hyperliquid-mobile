import {
  ChangeDetectionStrategy,
  Component,
  computed,
  input,
  ViewEncapsulation,
} from '@angular/core';
import { IonIcon, IonSpinner } from '@ionic/angular/standalone';
import { alertCircleOutline, informationCircleOutline, warningOutline } from 'ionicons/icons';

export type NoticeTone = 'info' | 'warning' | 'danger';

const ICONS: Record<NoticeTone, string> = {
  info: informationCircleOutline,
  warning: warningOutline,
  danger: alertCircleOutline,
};

/**
 * ============================================================================
 * LE MESSAGE IMPORTANT : UN CADRE, UNE ICÔNE, TROIS TONS
 *
 * - `info` (gris) : rien de faux. Ce qui manque encore, ce qu'on attend, ce que l'ordre va faire ;
 * - `warning` (jaune) : un risque à connaître, et on peut continuer ;
 * - `danger` (rouge) : une valeur fausse, un refus, un échec.
 *
 * Le jaune ne bloque jamais : c'est ce qui le distingue du rouge. La règle, ses sources et ce qui
 * reste du simple texte : `docs/conventions.md`, « Un message important a une seule forme ».
 *
 * L'icône vient du ton, elle ne se choisit pas : une couleur seule ne suffit pas (WCAG 1.4.1).
 * `busy` la remplace par un indicateur d'attente.
 *
 * Styles sans encapsulation : le contenu projeté (paragraphes, bouton) appartient au parent, et
 * chaque écran devrait sinon recopier ses marges.
 * ============================================================================
 */
@Component({
  selector: 'app-notice',
  standalone: true,
  imports: [IonIcon, IonSpinner],
  changeDetection: ChangeDetectionStrategy.OnPush,
  encapsulation: ViewEncapsulation.None,
  host: {
    '[attr.data-tone]': 'tone()',
    '[attr.role]': 'role()',
  },
  template: `
    @if (busy()) {
      <ion-spinner name="crescent" />
    } @else {
      <ion-icon aria-hidden="true" [icon]="icon()" />
    }
    <div class="notice-content"><ng-content /></div>
  `,
  styleUrl: './notice.component.scss',
})
export class NoticeComponent {
  readonly tone = input.required<NoticeTone>();
  readonly busy = input(false);

  protected readonly icon = computed(() => ICONS[this.tone()]);
  /** Un lecteur d'écran est interrompu par un risque ou une faute, pas par une information. */
  protected readonly role = computed(() => (this.tone() === 'info' ? 'status' : 'alert'));
}
