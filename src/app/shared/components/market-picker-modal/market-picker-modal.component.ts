import {
  Component,
  computed,
  inject,
  input,
  OnInit,
  signal,
  ChangeDetectionStrategy,
} from '@angular/core';
import { ModalController } from '@ionic/angular';
import {
  IonBadge,
  IonButton,
  IonButtons,
  IonContent,
  IonHeader,
  IonIcon,
  IonItem,
  IonLabel,
  IonList,
  IonNote,
  IonSearchbar,
  IonSegment,
  IonSegmentButton,
  IonSpinner,
  IonText,
  IonTitle,
  IonToolbar,
} from '@ionic/angular/standalone';
import { HttpErrorResponse } from '@angular/common/http';
import { HyperliquidMarketService } from '@services/hyperliquid-market.service';
import { extractErrorMessage } from '@utils/hl-error.utils';
import { hlMarketKind, hlPerpDexOf } from '@syldel/hl-shared-types';
import { addIcons } from 'ionicons';
import { alertCircleOutline, checkmarkCircle, closeOutline, searchOutline } from 'ionicons/icons';
import { marketSource, refusalMessage } from './market-source.util';
import {
  perpUniversesByDex,
  pickerMarkets,
  selectableHip3Dexes,
  type PerpUniverses,
  type PickerMarket,
} from './perp-catalogue.util';

export type MarketType = 'perp' | 'spot' | 'hip3';

@Component({
  selector: 'app-market-picker-modal',
  standalone: true,
  imports: [
    IonHeader,
    IonToolbar,
    IonTitle,
    IonButtons,
    IonButton,
    IonIcon,
    IonContent,
    IonText,
    IonList,
    IonItem,
    IonLabel,
    IonSegment,
    IonSegmentButton,
    IonSearchbar,
    IonSpinner,
    IonNote,
    IonBadge,
  ],
  providers: [ModalController],
  templateUrl: './market-picker-modal.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  styleUrls: ['./market-picker-modal.component.scss'],
})
export class MarketPickerModalComponent implements OnInit {
  private readonly modalCtrl = inject(ModalController);
  private readonly marketService = inject(HyperliquidMarketService);

  // ------------------------------------------------------------------
  //  Inputs
  // ------------------------------------------------------------------

  readonly initialValue = input<string | undefined>();

  /**
   * L'exchange pour lequel on choisit un marché. Sans lui, ce sélecteur n'a
   * rien de fiable à proposer : il ne connaît que les marchés Hyperliquid.
   * Volontairement non défaulté — voir `market-source.util.ts`.
   */
  readonly exchangeKey = input<string | undefined>();

  // ------------------------------------------------------------------
  //  State
  // ------------------------------------------------------------------
  marketType = signal<MarketType>('perp');
  searchQuery = signal('');
  isLoadingMarkets = signal(false);
  selectedDex = signal<string>('');

  /**
   * Ce qui n'a pas pu être chargé, dit à l'écran. Sans lui, une requête en
   * échec laissait le spinner tourner indéfiniment : l'abonnement n'avait pas
   * de branche `error`, donc `complete` ne venait jamais.
   */
  readonly loadError = signal<string | null>(null);

  /** Univers perp par dex (`''` = principal), lus en une requête — voir `perp-catalogue.util.ts`. */
  private perpUniverses = signal<PerpUniverses>(new Map());
  private spotNames = signal<string[]>([]);

  /** Seuls les dex HIP-3 qui gardent un marché vivant : un onglet qui n'ouvre que sur des délistés ne propose rien. */
  readonly dexNames = computed(() => selectableHip3Dexes(this.perpUniverses()));

  readonly source = computed(() => marketSource(this.exchangeKey()));
  readonly canList = computed(() => this.source().state === 'listable');
  readonly refusal = computed(() => refusalMessage(this.source()));

  readonly filteredMarkets = computed((): PickerMarket[] => {
    let markets: PickerMarket[];

    if (this.marketType() === 'perp') {
      markets = pickerMarkets(this.perpUniverses().get(''));
    } else if (this.marketType() === 'spot') {
      // Hyperliquid ne publie aucun drapeau de délistage pour le spot.
      markets = this.spotNames().map((name) => ({ name, isDelisted: false }));
    } else {
      markets = pickerMarkets(this.perpUniverses().get(this.selectedDex()));
    }

    const q = this.searchQuery().toLowerCase().trim();
    return q ? markets.filter((m) => m.name.toLowerCase().includes(q)) : markets;
  });

  // ------------------------------------------------------------------
  //  Lifecycle
  // ------------------------------------------------------------------
  ngOnInit(): void {
    addIcons({ closeOutline, searchOutline, checkmarkCircle, alertCircleOutline });

    if (!this.canList()) return;

    this.loadMarkets();

    const initial = this.initialValue();
    if (initial) {
      // `hlMarketKind` : un nom brut `@107` est un spot comme `PURR/USDC` — `includes('/')` ne le voyait pas.
      const kind = hlMarketKind(initial);
      if (kind === 'spot') {
        this.marketType.set('spot');
      } else if (kind === 'builderPerp') {
        this.marketType.set('hip3');
      }
    }
  }

  // ------------------------------------------------------------------
  //  Markets loading
  // ------------------------------------------------------------------
  private loadCount = 0;

  private loadMarkets(): void {
    this.isLoadingMarkets.set(true);
    this.loadError.set(null);
    this.loadCount = 0;

    this.marketService.getAllPerpMetas().subscribe({
      next: (metas) => {
        try {
          this.perpUniverses.set(perpUniversesByDex(metas));
        } catch (error) {
          this.fail('perp markets', error as Error);
          return;
        }
        this.selectedDex.set(this.initialDex() ?? this.dexNames()[0] ?? '');
      },
      error: (error) => {
        this.fail('perp markets', error);
        this.checkLoadingDone();
      },
      complete: () => this.checkLoadingDone(),
    });

    this.marketService.getSpotNames().subscribe({
      next: (names) => this.spotNames.set(names),
      error: (error) => {
        this.fail('spot markets', error);
        this.checkLoadingDone();
      },
      complete: () => this.checkLoadingDone(),
    });
  }

  /**
   * Le dex du marché déjà choisi, s'il est encore proposé. Un marché d'un dex
   * éteint (`vntl:ROBOT`) ouvre sur le premier dex vivant : son propre onglet
   * n'existe plus, et l'écran des paires du bot le signale déjà délisté.
   */
  private initialDex(): string | null {
    const initial = this.initialValue();
    const dex = initial && hlMarketKind(initial) === 'builderPerp' ? hlPerpDexOf(initial) : null;
    return dex && this.dexNames().includes(dex) ? dex : null;
  }

  private fail(what: string, error: HttpErrorResponse | Error): void {
    const reason = extractErrorMessage(error);
    console.error(`[MarketPicker] could not load ${what}`, error);
    this.loadError.set(`Could not load ${what}: ${reason}`);
  }

  private checkLoadingDone(): void {
    if (++this.loadCount >= 2) this.isLoadingMarkets.set(false);
  }

  // ------------------------------------------------------------------
  //  UI handlers
  // ------------------------------------------------------------------
  onMarketTypeChange(event: CustomEvent): void {
    const type = event.detail.value as MarketType;
    if (!['perp', 'spot', 'hip3'].includes(type)) return;
    this.marketType.set(type);
    this.searchQuery.set('');
  }

  onDexChange(event: CustomEvent): void {
    const dexName = event.detail.value as string;
    if (!dexName || dexName === this.selectedDex()) return;
    this.selectedDex.set(dexName);
    this.searchQuery.set('');
  }

  // ------------------------------------------------------------------
  //  Modal actions
  // ------------------------------------------------------------------
  select(name: string): void {
    if (!this.canList()) return;

    this.modalCtrl.dismiss(name, 'confirm');
  }

  dismiss(): void {
    this.modalCtrl.dismiss(null, 'cancel');
  }
}
