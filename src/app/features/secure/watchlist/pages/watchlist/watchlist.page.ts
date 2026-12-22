import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  signal,
  untracked,
} from '@angular/core';
import { Router } from '@angular/router';
import { CandleInterval } from '@syldel/hl-shared-types';
import {
  AlertController,
  IonButton,
  IonFab,
  IonFabButton,
  IonIcon,
  ModalController,
  ToastController,
} from '@ionic/angular/standalone';
import { AuthService } from '@auth/auth.service';
import { AppLifecycleService } from '@services/app-lifecycle.service';
import { HyperliquidCandleService } from '@services/hyperliquid-candle.service';
import { LoginModalPage } from '@shared/components/login-modal/login-modal.page';
import { RefreshableLayoutComponent } from '@shared/components/refreshable-layout/refreshable-layout.component';
import { SyncLogModalComponent } from '@shared/components/sync-log-modal/sync-log-modal.component';
import { SyncStatusBarComponent } from '@shared/components/sync-status-bar/sync-status-bar.component';
import { addIcons } from 'ionicons';
import {
  addOutline,
  alertCircleOutline,
  cloudDoneOutline,
  cloudOfflineOutline,
  cloudUploadOutline,
  syncOutline,
} from 'ionicons/icons';
import { AddWatchlistModalComponent } from '../../components/add-watchlist-modal/add-watchlist-modal.component';
import { ChartJoinModalComponent } from '../../components/chart-join-modal/chart-join-modal.component';
import { WatchlistCardComponent } from '../../components/watchlist-card/watchlist-card.component';
import { WatchlistSyncService } from '../../services/watchlist-sync.service';
import { WatchlistService } from '../../services/watchlist.service';
import type { ChartSide } from '../../utils/chart-merge.util';
import {
  chartMarksOf,
  chartSyncViewOf,
  type ChartSyncAction,
  type ChartSyncIcon,
} from '../../utils/chart-sync-status.util';
import { mayForceRefresh, watchlistRefreshCooldownMs } from '../../utils/forced-refresh.util';
import type { WatchlistItemChanges } from '../../utils/watchlist-store.util';

/** L'icône de l'en-tête pour chaque état. Sa couleur reste celle de la barre : la forme suffit. */
const SYNC_ICONS: Record<ChartSyncIcon, string> = {
  local: 'cloud-offline-outline',
  syncing: 'sync-outline',
  'not-sent': 'cloud-upload-outline',
  synced: 'cloud-done-outline',
  attention: 'alert-circle-outline',
};

@Component({
  selector: 'app-watchlist',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    RefreshableLayoutComponent,
    SyncStatusBarComponent,
    WatchlistCardComponent,
    IonButton,
    IonFab,
    IonFabButton,
    IonIcon,
  ],
  templateUrl: './watchlist.page.html',
  styleUrls: ['./watchlist.page.scss'],
})
export class WatchlistPage {
  private readonly watchlistService = inject(WatchlistService);
  private readonly watchlistSync = inject(WatchlistSyncService);
  private readonly auth = inject(AuthService);
  private readonly modalCtrl = inject(ModalController);
  private readonly alertCtrl = inject(AlertController);
  private readonly toastCtrl = inject(ToastController);
  private readonly lifecycle = inject(AppLifecycleService);
  private readonly candles = inject(HyperliquidCandleService);
  private readonly router = inject(Router);

  /**
   * Les charts tels qu'ils sont rangés, et non tels que le dernier chargement les a rendus : une
   * synchronisation en tâche de fond en apporte ou en retire sans que la page recharge (étape 5d).
   */
  readonly items = this.watchlistService.items;

  fetchFn = signal(this.buildFetchFn());

  /**
   * Ce que l'écran dit de la synchronisation : une ligne seulement quand il faut agir, une icône
   * dans l'en-tête toujours (décidé le 2026-12-21, voir `chart-sync-status.util.ts`).
   */
  readonly syncView = computed(() => {
    const watchlist = this.watchlistService.watchlist();
    if (watchlist === null) return null;
    return chartSyncViewOf({
      loggedIn: this.auth.isLoggedIn(),
      watchlist,
      phase: this.watchlistSync.phase(),
      problems: this.watchlistSync.problems(),
      missing: this.watchlistSync.missing(),
      now: Date.now(),
    });
  });

  readonly syncIcon = computed(() => {
    const view = this.syncView();
    return view === null ? null : SYNC_ICONS[view.icon];
  });

  /** La marque de chaque carte qui en porte une. */
  readonly marks = computed(() => {
    const watchlist = this.watchlistService.watchlist();
    return watchlist === null ? new Map() : chartMarksOf(watchlist, this.watchlistSync.problems());
  });

  /** Combien de fois la liste a été tirée pour relire les cours : les cartes le suivent. */
  readonly priceRefreshes = signal(0);

  /** Date de la dernière relecture forcée des cours — voir `watchlistRefreshCooldownMs`. */
  private lastPriceRefreshAt: number | null = null;

  /**
   * Le tirer-pour-rafraîchir relit les cours et le compte, les stratégies d'abord. Les cours n'attendent pas le
   * compte : ils viennent d'ailleurs, et un compte lent à répondre ne doit pas les retenir.
   *
   * Jusqu'au 2026-12-22, il ne relisait que le compte : les cartes gardaient leurs prix, sans le dire.
   */
  readonly refreshFn = signal(() => {
    this.refreshPrices();
    return this.watchlistSync.refresh().then(() => this.watchlistService.load());
  });

  constructor() {
    addIcons({
      addOutline,
      alertCircleOutline,
      cloudDoneOutline,
      cloudOfflineOutline,
      cloudUploadOutline,
      syncOutline,
    });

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

  actionLabel(action: ChartSyncAction): string {
    switch (action.kind) {
      case 'sign-in':
        return 'Sign in';
      case 'retry':
        return 'Retry';
      case 'review-join':
      case 'review-missing':
        return 'Review';
      case 'open-chart':
        return 'Open';
    }
  }

  async runSyncAction(action: ChartSyncAction): Promise<void> {
    switch (action.kind) {
      case 'sign-in':
        return this.signIn();
      case 'retry':
        return this.watchlistSync.refresh();
      case 'review-join':
        return this.reviewJoin();
      case 'review-missing':
        return this.reviewMissing();
      case 'open-chart':
        return this.navigateToDetail(action.coin);
    }
  }

  /** Le journal, avec en tête l'état que l'icône résume : c'est là qu'il se lit en clair. */
  async openSyncLog(): Promise<void> {
    const journal = this.watchlistService.watchlist()?.journal ?? [];
    const summary = this.syncView()?.summary ?? null;
    const modal = await this.modalCtrl.create({
      component: SyncLogModalComponent,
      componentProps: {
        journal: () => journal,
        collection: () => 'watchlist',
        summary: () => summary,
      },
    });
    await modal.present();
    await this.watchlistService.markJournalRead();
  }

  /** La connexion relance la synchronisation d'elle-même : le service suit l'arrivée du jeton. */
  private async signIn(): Promise<void> {
    const modal = await this.modalCtrl.create({
      component: LoginModalPage,
      cssClass: 'login-modal',
    });
    await modal.present();
  }

  /** Une même paire diffère ici et sur le compte, à la première jonction : un choix par paire. */
  private async reviewJoin(): Promise<void> {
    const phase = this.watchlistSync.phase();
    if (phase.kind !== 'join-needed') return;

    const modal = await this.modalCtrl.create({
      component: ChartJoinModalComponent,
      componentProps: { plan: () => phase.plan },
    });
    await modal.present();

    const { data, role } = await modal.onDidDismiss<ReadonlyMap<string, ChartSide>>();
    if (role === 'confirm' && data) await this.watchlistSync.confirmJoin(data);
  }

  /**
   * Des charts synchronisés autrefois que le compte n'a plus, sans trace : une trace purgée après
   * 90 jours, ou un compte vidé. Les deux se ressemblent ; l'utilisateur tranche.
   */
  private async reviewMissing(): Promise<void> {
    const missing = this.watchlistSync.missing();
    if (missing.length === 0) return;

    const names = missing.map((item) => item.coin).join(', ');
    const [was, it] = missing.length === 1 ? ['was', 'it'] : ['were', 'them'];
    const alert = await this.alertCtrl.create({
      header: 'No longer on your account',
      message:
        `${names} ${was} synced with your account before, and the account no longer holds ${it}, ` +
        'not even as a removal: removed on another device more than 90 days ago, or the account ' +
        `was emptied. Remove ${it} here, or send ${it} back?`,
      buttons: [
        { text: 'Not now', role: 'cancel' },
        { text: 'Send back', role: 'send-back' },
        { text: 'Remove here', role: 'destructive' },
      ],
    });
    await alert.present();

    const { role } = await alert.onDidDismiss();
    if (role === 'send-back') await this.watchlistSync.resolveMissing('send-back');
    if (role === 'destructive') await this.watchlistSync.resolveMissing('remove');
  }

  /**
   * Relit les bougies de toutes les cartes chez Hyperliquid : leur cache vit jusqu'à un quart d'intervalle, et
   * le servir ne rafraîchirait rien. Pas trop souvent, une lecture par carte ; un geste retenu se dit.
   */
  private refreshPrices(): void {
    const items = this.items();
    const now = Date.now();
    const cooldownMs = watchlistRefreshCooldownMs(items.length);

    // Pas d'exception après un échec, contrairement au chart : sur un 429, dix cartes tirées sans délai
    // prolongeraient la limite.
    if (!mayForceRefresh(now, this.lastPriceRefreshAt, false, cooldownMs)) {
      const waitMs = (this.lastPriceRefreshAt ?? now) + cooldownMs - now;
      void this.showToast(
        `Prices were just requested. Pull again in ${Math.ceil(waitMs / 1000)} s.`,
        'warning',
      );
      return;
    }

    this.lastPriceRefreshAt = now;
    for (const { coin, interval } of items) this.candles.invalidate(coin, interval);
    this.priceRefreshes.update((count) => count + 1);
  }

  private buildFetchFn() {
    return async () => {
      await this.watchlistService.load();
      return this.watchlistService.items();
    };
  }

  private async showToast(
    message: string,
    color: 'success' | 'warning' | 'danger' = 'success',
  ): Promise<void> {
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
