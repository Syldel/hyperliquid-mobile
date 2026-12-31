import {
  afterNextRender,
  ChangeDetectionStrategy,
  Component,
  computed,
  ElementRef,
  inject,
  input,
  output,
} from '@angular/core';
import { IonButton } from '@ionic/angular/standalone';
import { NoticeComponent } from '@shared/components/notice/notice.component';
import { describeSaveFailure, type SaveFailure } from '../../domain/save-failure.util';

/**
 * Un enregistrement qui n'a pas abouti, à côté de ce qu'il concerne : la carte d'une paire, le rang d'un
 * exchange, ou le haut de la page pour une paire qui n'a pas de carte.
 *
 * L'écran y mène quand il naît : le bouton d'ajout suit le défilement, et le haut de la page peut être
 * loin. `nearest` ne bouge rien quand le message est déjà visible.
 */
@Component({
  selector: 'app-save-failure-notice',
  standalone: true,
  imports: [IonButton, NoticeComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <app-notice tone="danger" [busy]="busy()">
      <p>
        <strong>{{ text().title }}</strong>
      </p>
      <p>{{ text().detail }}</p>
      @if (failure().retryable) {
        <ion-button fill="outline" color="danger" [disabled]="busy()" (click)="retry.emit()">
          Try again
        </ion-button>
      }
    </app-notice>
  `,
  // La marge de défilement du bas laisse la place du bouton flottant, qui couvrirait le message.
  styles: `
    :host {
      display: block;
      scroll-margin: 16px 0 96px;
    }
  `,
})
export class SaveFailureNoticeComponent {
  readonly failure = input.required<SaveFailure>();
  /** Une écriture au même endroit est en vol : l'indicateur d'attente dit pourquoi le bouton est éteint. */
  readonly busy = input(false);
  readonly retry = output<void>();

  protected readonly text = computed(() => describeSaveFailure(this.failure()));

  constructor() {
    const host = inject<ElementRef<HTMLElement>>(ElementRef);
    afterNextRender(() => host.nativeElement.scrollIntoView({ block: 'nearest' }));
  }
}
