import { CommonModule } from '@angular/common';
import {
  Component,
  computed,
  effect,
  ElementRef,
  inject,
  input,
  OnDestroy,
  output,
  signal,
  untracked,
  viewChild,
  ChangeDetectionStrategy,
} from '@angular/core';
import {
  AlertController,
  IonCard,
  IonCardContent,
  IonIcon,
  IonSkeletonText,
  ModalController,
} from '@ionic/angular/standalone';
import { SmartDecimalPipe } from '@pipes/smart-decimal.pipe';
import { AppLifecycleService } from '@services/app-lifecycle.service';
import { HyperliquidCandleService } from '@services/hyperliquid-candle.service';
import { CandleInterval, CandleSnapshot } from '@syldel/hl-shared-types';
import { addIcons } from 'ionicons';
import {
  alertOutline,
  closeOutline,
  cloudUploadOutline,
  ellipsisHorizontalOutline,
  gitCompareOutline,
  trendingDownOutline,
  trendingUpOutline,
} from 'ionicons/icons';
import {
  CandlestickData,
  CandlestickSeries,
  ColorType,
  createChart,
  IChartApi,
  ISeriesApi,
  Time,
} from 'lightweight-charts';
import { Subscription } from 'rxjs';
import { WatchlistItem } from '../../models/watchlist-item.model';
import type { ChartMark } from '../../utils/chart-sync-status.util';
import type { WatchlistItemChanges } from '../../utils/watchlist-store.util';

@Component({
  selector: 'app-watchlist-card',
  templateUrl: './watchlist-card.component.html',
  styleUrls: ['./watchlist-card.component.scss'],
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [CommonModule, IonCard, IonCardContent, IonIcon, IonSkeletonText, SmartDecimalPipe],
})
export class WatchlistCardComponent implements OnDestroy {
  // ── Inputs / Outputs ────────────────────────────────────────────────────────
  readonly item = input.required<WatchlistItem>();
  /**
   * Ce que la synchronisation dit de ce chart, ou `null` : un coin de la carte (étape 5e). Une icône
   * seule — à 360 px une carte fait 154 px, sans place pour une phrase — ; la phrase est dans la
   * ligne d'état et dans le journal.
   */
  readonly mark = input<ChartMark | null>(null);
  /** Combien de fois la liste a été tirée pour relire les cours : la carte relit à chaque changement. */
  readonly refreshes = input(0);
  readonly markLabel = computed(() => {
    switch (this.mark()) {
      case 'conflict':
        return 'Changed here and on another device: waits for your choice';
      case 'refused':
        return 'Refused by your account';
      case 'not-sent':
        return 'Not on your account yet';
      case null:
        return null;
    }
  });
  readonly removeRequested = output<string>();
  readonly itemUpdated = output<{ coin: string } & WatchlistItemChanges>();
  readonly clicked = output<string>();

  // ── View query — always in DOM, never inside @if ────────────────────────────
  readonly chartEl = viewChild.required<ElementRef<HTMLDivElement>>('chartEl');

  private readonly hlCandle = inject(HyperliquidCandleService);
  private readonly alertCtrl = inject(AlertController);
  private readonly lifecycle = inject(AppLifecycleService);
  private readonly modalCtrl = inject(ModalController);

  private chart?: IChartApi;
  private series?: ISeriesApi<'Candlestick'>;
  private resizeObserver?: ResizeObserver;

  // Des valeurs simples : une synchronisation qui remplace l'élément à l'identique ne relit rien.
  private readonly coin = computed(() => this.item().coin);
  private readonly interval = computed(() => this.item().interval);

  // ── State signals ───────────────────────────────────────────────────────────
  readonly loading = signal(true);
  /**
   * Pourquoi la carte n'a pas de bougies, ou `null` si elle en a. Une réponse vide et une lecture qui a
   * échoué ne se disent pas pareil : la première décrit le marché, la seconde le réseau ou l'API.
   */
  readonly failure = signal<'No data' | 'Failed to load' | null>(null);
  readonly currentPrice = signal<number>(0);
  readonly priceChange = signal<number>(0);

  // ── Computed ────────────────────────────────────────────────────────────────
  readonly changeSign = computed(() => (this.priceChange() >= 0 ? '+' : ''));

  constructor() {
    addIcons({
      closeOutline,
      trendingUpOutline,
      trendingDownOutline,
      ellipsisHorizontalOutline,
      alertOutline,
      cloudUploadOutline,
      gitCompareOutline,
    });

    /**
     * Le **seul** endroit qui lit les bougies : à la création, au retour au premier plan, quand on tire la
     * liste, et quand la paire ou l'intervalle change, d'où que vienne le changement (la carte, le chart, un
     * autre appareil).
     *
     * Jusqu'au 2026-12-22, `ngAfterViewInit` lisait aussi : deux requêtes par carte à 2 ms d'écart, donc le
     * double de poids chez Hyperliquid. Et un intervalle changé hors de la carte changeait son étiquette sans
     * ses bougies.
     *
     * Le chart se crée ici, avant la première lecture : des bougies en cache arrivent aussitôt, et n'auraient
     * sinon rien où se dessiner.
     */
    effect((onCleanup) => {
      const el = this.chartEl().nativeElement;
      this.lifecycle.foregroundCount();
      this.refreshes();
      const coin = this.coin();
      const interval = this.interval();

      const reading = untracked(() => {
        if (!this.resizeObserver) {
          this.initChart(el);
          this.followSize(el);
        }
        return this.loadCandles(coin, interval);
      });
      // La réponse d'une lecture dépassée arriverait sous l'étiquette de la suivante.
      onCleanup(() => reading.unsubscribe());
    });
  }

  ngOnDestroy(): void {
    this.resizeObserver?.disconnect();
    this.chart?.remove();
  }

  onClick(event: MouseEvent): void {
    event.stopPropagation();
    this.clicked.emit(this.item().coin);
  }

  async openEditModal(event: Event): Promise<void> {
    event.stopPropagation();

    const { AddWatchlistModalComponent } =
      await import('../add-watchlist-modal/add-watchlist-modal.component');

    const modal = await this.modalCtrl.create({
      component: AddWatchlistModalComponent,
      componentProps: {
        initialItem: signal(this.item()),
      },
      breakpoints: [0, 1],
      initialBreakpoint: 1,
    });
    await modal.present();

    const { data, role } = await modal.onDidDismiss<{ coin: string; interval: CandleInterval }>();
    // Les bougies suivent l'élément enregistré : si l'écriture échoue, la carte garde les anciennes sous
    // l'ancien intervalle.
    if (role === 'confirm' && data) this.itemUpdated.emit(data);
  }

  async confirmRemove(event: Event): Promise<void> {
    event.stopPropagation();
    const { coin } = this.item();
    const alert = await this.alertCtrl.create({
      header: 'Remove from watchlist',
      message: `Remove ${coin}?`,
      buttons: [
        { text: 'Cancel', role: 'cancel' },
        {
          text: 'Remove',
          role: 'destructive',
          handler: () => this.removeRequested.emit(coin),
        },
      ],
    });
    await alert.present();
  }

  private initChart(el: HTMLDivElement): void {
    this.chart = createChart(el, {
      width: el.clientWidth,
      height: el.clientHeight,
      layout: {
        background: { type: ColorType.Solid, color: 'transparent' },
        textColor: 'rgba(255,255,255,0.3)',
      },
      grid: {
        vertLines: { visible: false },
        horzLines: { visible: false },
      },
      crosshair: { horzLine: { visible: false }, vertLine: { visible: false } },
      rightPriceScale: { visible: false },
      leftPriceScale: { visible: false },
      timeScale: { visible: false, borderVisible: false },
      handleScroll: false,
      handleScale: false,
    });

    this.series = this.chart.addSeries(CandlestickSeries, {
      upColor: '#26c17b',
      downColor: '#ef5350',
      borderVisible: false,
      wickUpColor: '#26c17b',
      wickDownColor: '#ef5350',
    });
  }

  /**
   * Le chart suit la taille de son cadre, sans attendre une lecture. La page crée ses cartes avant de les
   * afficher (`RefreshableLayoutComponent` ne pose son contenu qu'une fois la liste lue) : le chart naît donc
   * large de 0. Il ne prenait sa taille qu'à l'arrivée des bougies ; arrivées avant l'affichage, il restait vide
   * sous un prix juste (reproduit le 2026-12-22).
   */
  private followSize(el: HTMLDivElement): void {
    this.resizeObserver = new ResizeObserver(() => {
      const { clientWidth: width, clientHeight: height } = el;
      // Liste cachée derrière un chart, ou pas encore affichée : la taille d'avant reste la bonne.
      if (width === 0 || height === 0) return;
      this.chart?.applyOptions({ width, height });
      this.chart?.timeScale().fitContent();
    });
    this.resizeObserver.observe(el);
  }

  private loadCandles(coin: string, interval: CandleInterval): Subscription {
    this.loading.set(true);
    this.failure.set(null);
    return this.hlCandle.getRecentCandles(coin, interval).subscribe({
      next: (candles: CandleSnapshot[]) => {
        if (!candles.length) {
          this.failure.set('No data');
          this.loading.set(false);
          return;
        }

        const data: CandlestickData<Time>[] = candles.map((c) => ({
          time: (c.t / 1000) as Time,
          open: parseFloat(c.o),
          high: parseFloat(c.h),
          low: parseFloat(c.l),
          close: parseFloat(c.c),
        }));

        this.series?.setData(data);
        this.chart?.timeScale().fitContent();

        const last = candles[candles.length - 1];
        const first = candles[0];
        this.currentPrice.set(parseFloat(last.c));
        this.priceChange.set(
          ((parseFloat(last.c) - parseFloat(first.o)) / parseFloat(first.o)) * 100,
        );
        this.loading.set(false);
      },
      error: () => {
        this.failure.set('Failed to load');
        this.loading.set(false);
      },
    });
  }
}
