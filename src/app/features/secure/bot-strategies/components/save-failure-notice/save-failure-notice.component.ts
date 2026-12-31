import {
  afterNextRender,
  ChangeDetectionStrategy,
  Component,
  computed,
  ElementRef,
  inject,
  input,
} from '@angular/core';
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
  imports: [NoticeComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <app-notice tone="danger">
      <p>
        <strong>{{ text().title }}</strong>
      </p>
      <p>{{ text().detail }}</p>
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

  protected readonly text = computed(() => describeSaveFailure(this.failure()));

  constructor() {
    const host = inject<ElementRef<HTMLElement>>(ElementRef);
    afterNextRender(() => host.nativeElement.scrollIntoView({ block: 'nearest' }));
  }
}
