import { DatePipe, DecimalPipe } from '@angular/common';
import {
  Component,
  computed,
  DestroyRef,
  effect,
  inject,
  signal,
  untracked,
  ChangeDetectionStrategy,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { addIcons } from 'ionicons';
import { informationCircleOutline } from 'ionicons/icons';
import { builderDexOf, formatDecimalRate } from '@utils/fee-rate.utils';
import {
  IonBadge,
  IonButton,
  IonButtons,
  IonContent,
  IonDatetime,
  IonDatetimeButton,
  IonItem,
  IonLabel,
  IonList,
  IonHeader,
  IonIcon,
  IonModal,
  IonSelect,
  IonSelectOption,
  IonTitle,
  IonToolbar,
} from '@ionic/angular/standalone';
import { AppLifecycleService } from '@services/app-lifecycle.service';
import { HyperliquidInfoService } from '@services/hyperliquid-info.service';
import { HyperliquidMarketService } from '@services/hyperliquid-market.service';
import { MenuBasePage } from '@shared/components/base-page/menu-base-page';
import { RefreshableLayoutComponent } from '@shared/components/refreshable-layout/refreshable-layout.component';
import { HLUserFill } from '@syldel/hl-shared-types';
import { fillSideBadge } from '@utils/order-labels.util';
import { SideBadgeComponent } from '@shared/components/side-badge/side-badge.component';
import { interval, Observable } from 'rxjs';

@Component({
  selector: 'app-user-fills',
  standalone: true,
  imports: [
    SideBadgeComponent,
    DatePipe,
    DecimalPipe,
    RefreshableLayoutComponent,
    IonList,
    IonItem,
    IonLabel,
    IonBadge,
    IonDatetime,
    IonDatetimeButton,
    IonModal,
    IonSelect,
    IonSelectOption,
    IonButton,
    IonButtons,
    IonContent,
    IonHeader,
    IonIcon,
    IonTitle,
    IonToolbar,
  ],
  templateUrl: './user-fills.page.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  styleUrls: ['./user-fills.page.scss'],
})
export class UserFillsPage extends MenuBasePage {
  private readonly destroyRef = inject(DestroyRef);
  private readonly hlInfo = inject(HyperliquidInfoService);
  private readonly hlMarket = inject(HyperliquidMarketService);
  private readonly lifecycle = inject(AppLifecycleService);

  /**
   * Les taux de ce compte, ou la raison pour laquelle ils ne sont pas là.
   *
   * ⚠️ Lus sur l'**API publique**, comme les remplissages de cette page :
   * `userFees` prend l'adresse en paramètre et ne demande aucune signature.
   * Une première version passait par le gateway, donc par son `UserAuthGuard` —
   * et `/secure` étant gardé par `WalletGuard`, qui n'exige qu'une adresse
   * mémorisée, le bandeau était vide dans le mode normal de l'app. La frontière
   * est posée par `docs/ecosystem.md` : le gateway sert ce qui **engage** un
   * compte, l'API publique sert l'information.
   *
   * `null` tant que la réponse n'est pas là, **et** si elle est illisible : un
   * écran de frais qui affiche `0%` sur une lecture ratée annonce la gratuité.
   */
  readonly feeRates = signal<{ taker: string; maker: string } | null>(null);
  readonly feeRatesNote = signal('…');

  fills = signal<HLUserFill[]>([]);
  coinFilter = signal<string>('');
  coinsResolved = signal(false);

  filteredFills = computed(() => {
    const coin = this.coinFilter().trim().toUpperCase();
    const fills = coin
      ? this.fills().filter((f) => f.coin.toUpperCase().includes(coin))
      : this.fills();
    return fills.slice().sort((a, b) => b.time - a.time);
  });

  availableCoins = computed(() => [...new Set(this.fills().map((f) => f.coin))].sort());

  coinCounts = computed(() => {
    const counts = new Map<string, number>();
    for (const fill of this.fills()) {
      counts.set(fill.coin, (counts.get(fill.coin) ?? 0) + 1);
    }
    return counts;
  });

  totalPnl = computed(() =>
    this.filteredFills().reduce((sum, f) => sum + parseFloat(f.closedPnl), 0),
  );

  /**
   * Le côté de l'exécution, LONG / SHORT (BUY / SELL sur un spot) : `Close Short` est un achat, donc
   * LONG (2026-11-20, `fillSideBadge`). Un `dir` que l'on ne classe pas s'écrit tel quel.
   */
  readonly sideBadge = fillSideBadge;

  readonly maxDate = signal(this.getCurrentMaxDate());
  readonly startDateStr = signal(this.toLocalISO(this.daysAgo(7)));
  readonly endDateStr = signal(this.toLocalISO(new Date()));
  readonly activeShortcut = signal<'24h' | '7d' | null>('7d');

  fetchFn = signal(this.buildFetchFn());

  constructor() {
    super();
    addIcons({ informationCircleOutline });

    // Met à jour maxDate chaque minute
    interval(60_000)
      .pipe(takeUntilDestroyed())
      .subscribe(() => this.maxDate.set(this.getCurrentMaxDate()));

    /**
     * Au premier passage **et** à chaque retour en avant-plan.
     *
     * Les taux ont rejoint cet effet plutôt que d'en avoir un à eux : ils
     * dépendent du même et unique signal. Le barème est réévalué à la fin de
     * chaque jour UTC, donc une app laissée ouverte la nuit afficherait sinon le
     * palier de la veille — exactement la raison qui fait aussi reculer les
     * dates du filtre.
     */
    effect(() => {
      this.lifecycle.foregroundCount();
      untracked(() => {
        if (this.activeShortcut() === '24h') {
          this.startDateStr.set(this.toLocalISO(this.daysAgo(1)));
        } else if (this.activeShortcut() === '7d') {
          this.startDateStr.set(this.toLocalISO(this.daysAgo(7)));
        }
        this.endDateStr.set(this.toLocalISO(new Date()));
        this.fetchFn.set(this.buildFetchFn());
        this.loadFeeRates();
      });
    });
  }

  private getCurrentMaxDate(): string {
    const d = new Date();
    d.setSeconds(0, 0);
    return this.toLocalISO(d);
  }

  /**
   * Lit les deux taux du compte, et ne garde que ce qui est **lisible**.
   *
   * Hyperliquid rend ses taux en chaînes décimales ; `Number('')` vaudrait `0`,
   * soit un taux parfaitement plausible. `parseDecimalRate` refuse donc tout ce
   * qui n'est pas un décimal, et l'écran montre un trou plutôt qu'un chiffre
   * inventé.
   */
  private loadFeeRates(): void {
    this.feeRatesNote.set('…');
    this.hlInfo
      .getUserFees()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (fees) => {
          const taker = formatDecimalRate(fees?.userCrossRate);
          const maker = formatDecimalRate(fees?.userAddRate);
          if (taker === null || maker === null) {
            this.feeRates.set(null);
            this.feeRatesNote.set('unreadable');
            return;
          }
          this.feeRates.set({ taker, maker });
        },
        error: () => {
          this.feeRates.set(null);
          this.feeRatesNote.set('unavailable');
        },
      });
  }

  private buildFetchFn() {
    const startTime = new Date(this.startDateStr()).getTime();
    const endTime = new Date(this.endDateStr()).getTime();
    return () => this.hlInfo.getUserFillsByTime({ startTime, endTime }) as Observable<HLUserFill[]>;
  }

  onDataLoaded(fills: HLUserFill[]): void {
    this.fills.set(fills);
    this.coinsResolved.set(false);
    this.resolveAllCoins(fills);
  }

  private resolveAllCoins(fills: HLUserFill[]): void {
    const coins = fills.map((f) => f.coin);
    this.hlMarket.resolveCoins(coins).subscribe(() => {
      this.coinsResolved.set(true);
    });
  }

  displayCoin(coin: string): string {
    return this.hlMarket.displayCoin(coin);
  }

  /**
   * Le dex d'un marché HIP-3, ou `null` quand le palier du compte s'applique.
   *
   * Affiché sur la ligne parce que la bannière, elle, ne peut rien en dire :
   * le taux payé y vaut le palier multiplié par l'échelle du déployeur, que
   * personne ne lit dans cet écosystème. Voir `fee-rate.utils.ts`.
   */
  builderDexOf(coin: string): string | null {
    return builderDexOf(coin);
  }

  private toLocalISO(date: Date): string {
    return new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 19);
  }

  private daysAgo(days: number): Date {
    return new Date(Date.now() - days * 24 * 60 * 60 * 1000);
  }

  isOpen(fill: HLUserFill): boolean {
    return fill.dir.toLowerCase().includes('open');
  }

  onStartChange(event: CustomEvent): void {
    this.activeShortcut.set(null);
    this.startDateStr.set(event.detail.value);
    this.fetchFn.set(this.buildFetchFn());
  }

  onEndChange(event: CustomEvent): void {
    this.activeShortcut.set(null);
    this.endDateStr.set(event.detail.value);
    this.fetchFn.set(this.buildFetchFn());
  }

  setLast24h(): void {
    this.activeShortcut.set('24h');
    this.startDateStr.set(this.toLocalISO(this.daysAgo(1)));
    this.endDateStr.set(this.toLocalISO(new Date()));
    this.fetchFn.set(this.buildFetchFn());
  }

  setLastWeek(): void {
    this.activeShortcut.set('7d');
    this.startDateStr.set(this.toLocalISO(this.daysAgo(7)));
    this.endDateStr.set(this.toLocalISO(new Date()));
    this.fetchFn.set(this.buildFetchFn());
  }

  openWatchlist(event: Event, coin: string): void {
    event.stopPropagation();
    this.router.navigate(['/secure/watchlist/detail', coin], {
      state: { backHref: '/secure/user-fills' },
    });
  }
}
