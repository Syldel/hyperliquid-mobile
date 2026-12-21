import {
  ChangeDetectionStrategy,
  Component,
  effect,
  inject,
  signal,
  untracked,
} from '@angular/core';
import { Router } from '@angular/router';
import { CandleInterval } from '@syldel/hl-shared-types';
import {
  IonFab,
  IonFabButton,
  IonIcon,
  ModalController,
  ToastController,
} from '@ionic/angular/standalone';
import { AppLifecycleService } from '@services/app-lifecycle.service';
import { RefreshableLayoutComponent } from '@shared/components/refreshable-layout/refreshable-layout.component';
import { addIcons } from 'ionicons';
import { addOutline } from 'ionicons/icons';
import { AddWatchlistModalComponent } from '../../components/add-watchlist-modal/add-watchlist-modal.component';
import { WatchlistCardComponent } from '../../components/watchlist-card/watchlist-card.component';
import { WatchlistSyncService } from '../../services/watchlist-sync.service';
import { WatchlistService } from '../../services/watchlist.service';
import type { WatchlistItemChanges } from '../../utils/watchlist-store.util';

@Component({
  selector: 'app-watchlist',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RefreshableLayoutComponent, WatchlistCardComponent, IonFab, IonFabButton, IonIcon],
  templateUrl: './watchlist.page.html',
  styleUrls: ['./watchlist.page.scss'],
})
export class WatchlistPage {
  private readonly watchlistService = inject(WatchlistService);
  private readonly watchlistSync = inject(WatchlistSyncService);
  private readonly modalCtrl = inject(ModalController);
  private readonly toastCtrl = inject(ToastController);
  private readonly lifecycle = inject(AppLifecycleService);
  private readonly router = inject(Router);

  /**
   * Les charts tels qu'ils sont rangés, et non tels que le dernier chargement les a rendus : une
   * synchronisation en tâche de fond en apporte ou en retire sans que la page recharge (étape 5d).
   */
  readonly items = this.watchlistService.items;

  fetchFn = signal(this.buildFetchFn());

  /** Le tirer-pour-rafraîchir relit aussi le compte, les stratégies d'abord. */
  readonly refreshFn = signal(() =>
    this.watchlistSync.refresh().then(() => this.watchlistService.load()),
  );

  constructor() {
    addIcons({ addOutline });

    effect(() => {
      this.lifecycle.foregroundCount();
      untracked(() => this.fetchFn.set(this.buildFetchFn()));
    });
  }

  async openAddModal(): Promise<void> {
    const modal = await this.modalCtrl.create({
      component: AddWatchlistModalComponent,
      breakpoints: [0, 1],
      initialBreakpoint: 1,
    });
    await modal.present();

    const { data, role } = await modal.onDidDismiss<{ coin: string; interval: CandleInterval }>();
    if (role !== 'confirm' || !data) return;

    // Le succès s'annonçait avant d'être acquis : sans wallet, l'écriture
    // sortait en silence et « added to watchlist » s'affichait quand même.
    try {
      await this.watchlistService.add(data.coin, data.interval);
    } catch {
      await this.showToast('Could not add the pair — nothing was written.', 'danger');
      return;
    }

    this.fetchFn.set(this.buildFetchFn());
    this.showToast(`${data.coin} added to watchlist`);
  }

  async onRemove(coin: string): Promise<void> {
    const item = this.watchlistService.getByCoin(coin);

    try {
      await this.watchlistService.remove(coin);
    } catch {
      // Sans ça, la liste se redessinait inchangée et le geste paraissait
      // ignoré — une suppression qui semble ne pas avoir pris se refait.
      await this.showToast('Could not remove the pair — nothing was written.', 'danger');
      return;
    }

    this.fetchFn.set(this.buildFetchFn());
    if (item) this.showToast(`${item.coin} removed`);
  }

  async onItemUpdated(data: { coin: string } & WatchlistItemChanges): Promise<void> {
    const { coin, ...changes } = data;

    try {
      await this.watchlistService.update(coin, changes);
    } catch (error) {
      // La raison compte : un chart venu d'une version plus récente de l'app refuse tout changement,
      // et le refaire n'y changerait rien.
      const reason = error instanceof Error ? ` ${error.message}` : '';
      await this.showToast(`Change not saved — nothing was written.${reason}`, 'danger');
      return;
    }

    this.fetchFn.set(this.buildFetchFn());
  }

  private buildFetchFn() {
    return async () => {
      await this.watchlistService.load();
      return this.watchlistService.items();
    };
  }

  private async showToast(message: string, color: 'success' | 'danger' = 'success'): Promise<void> {
    const toast = await this.toastCtrl.create({
      message,
      duration: color === 'danger' ? 4000 : 2000,
      position: 'bottom',
      color,
    });
    await toast.present();
  }

  navigateToDetail(coin: string): void {
    this.router.navigate(['/secure/watchlist/detail', coin]);
  }
}
