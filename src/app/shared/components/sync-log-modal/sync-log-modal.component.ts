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
import {
  describeSyncEvent,
  formatSyncTime,
  type SyncedCollectionName,
} from '@sync/sync-journal-wording.util';
import type { SyncEvent } from '@sync/synced-collection.util';

/**
 * Le journal de la synchronisation : ce qu'elle a fait ici, le plus récent en haut. Il est là
 * pour qu'on puisse toujours comprendre après coup pourquoi une stratégie ou un chart a changé,
 * disparu, ou pourquoi une copie « (conflict …) » est apparue.
 *
 * Commun à la bibliothèque et à la watchlist depuis l'étape 5e (2026-12-21). La watchlist y ajoute
 * `summary`, l'état de sa synchronisation : sa ligne d'état n'apparaît que lorsqu'il faut agir, et
 * c'est ici que se lit le reste — ce qui n'est pas encore envoyé, l'heure de la dernière synchro.
 */
@Component({
  selector: 'app-sync-log-modal',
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
  templateUrl: './sync-log-modal.component.html',
})
export class SyncLogModalComponent {
  private readonly modalCtrl = inject(ModalController);

  readonly journal = input.required<readonly SyncEvent[]>();
  readonly collection = input.required<SyncedCollectionName>();
  /** L'état de la synchronisation, en tête du journal ; `null` pour ne rien en dire ici. */
  readonly summary = input<string | null>(null);

  readonly lines = computed(() => {
    const now = Date.now();
    const collection = this.collection();
    return [...this.journal()].reverse().map((event) => ({
      text: describeSyncEvent(event, collection),
      when: formatSyncTime(event.at, now),
    }));
  });

  close(): Promise<boolean> {
    return this.modalCtrl.dismiss();
  }
}
