import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import {
  IonButton,
  IonButtons,
  IonContent,
  IonHeader,
  IonItem,
  IonLabel,
  IonList,
  IonTitle,
  IonToolbar,
  ModalController,
} from '@ionic/angular/standalone';
import type { SyncEvent } from '../../domain/library-state.util';
import { describeSyncEvent, formatSyncTime } from '../../domain/library-sync-status.util';

/**
 * Le journal de la synchronisation : ce qu'elle a fait ici, le plus récent en haut. Il est là
 * pour qu'on puisse toujours comprendre après coup pourquoi une stratégie a changé, disparu, ou
 * pourquoi une copie « (conflict …) » est apparue.
 */
@Component({
  selector: 'app-library-sync-log-modal',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    IonHeader,
    IonToolbar,
    IonTitle,
    IonButtons,
    IonButton,
    IonContent,
    IonList,
    IonItem,
    IonLabel,
  ],
  templateUrl: './library-sync-log-modal.component.html',
})
export class LibrarySyncLogModalComponent {
  private readonly modalCtrl = inject(ModalController);

  readonly journal = input.required<readonly SyncEvent[]>();

  readonly lines = computed(() => {
    const now = Date.now();
    return [...this.journal()]
      .reverse()
      .map((event) => ({ text: describeSyncEvent(event), when: formatSyncTime(event.at, now) }));
  });

  close(): Promise<boolean> {
    return this.modalCtrl.dismiss();
  }
}
