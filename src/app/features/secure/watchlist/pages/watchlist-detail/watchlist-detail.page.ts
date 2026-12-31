import {
  ChangeDetectionStrategy,
  Component,
  computed,
  ElementRef,
  OnDestroy,
  OnInit,
  effect,
  inject,
  LOCALE_ID,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router } from '@angular/router';
import {
  IonBadge,
  IonButton,
  IonChip,
  IonIcon,
  IonSkeletonText,
  ModalController,
  ToastController,
} from '@ionic/angular/standalone';
import { AppLifecycleService } from '@services/app-lifecycle.service';
import { BotService } from '@services/bot.service';
import { ChartAnalysisService } from '@services/chart-analysis.service';
import { UserService } from '@services/user.service';
import { HLCacheSource, HyperliquidCacheService } from '@services/hyperliquid-cache.service';
import { HyperliquidCandleService } from '@services/hyperliquid-candle.service';
import { HyperliquidMarketService } from '@services/hyperliquid-market.service';
import { IndicatorPickerComponent } from '@shared/components/indicator-picker/indicator-picker.component';
import { ActiveIndicator } from '@shared/components/indicator-picker/models/indicator.model';
import { NoticeComponent } from '@shared/components/notice/notice.component';
import { RefreshableLayoutComponent } from '@shared/components/refreshable-layout/refreshable-layout.component';
import {
  CANDLE_INTERVAL_MINUTES,
  CANDLE_INTERVALS,
  CandleInterval,
  CandleSnapshot,
  HLFrontendOpenOrder,
  HLOrderStatusData,
  HLUserFill,
} from '@syldel/hl-shared-types';
import {
  AnalysisCandle,
  AnalysisRequest,
  AnalysisResponse,
  BacktestReport,
  IExchangeStrategy,
  IndicatorMetadata,
  PositionSide,
} from '@syldel/trading-shared-types';
import { chartIntervalFor, snapToCandleGrid } from '@utils/hl-interval.utils';
import { addIcons } from 'ionicons';
import {
  addOutline,
  alertCircleOutline,
  calendarOutline,
  closeCircle,
  createOutline,
  chevronForwardOutline,
  chevronUpOutline,
  receiptOutline,
  refreshOutline,
  statsChartOutline,
  timeOutline,
} from 'ionicons/icons';
import {
  CandlestickSeries,
  ColorType,
  HistogramSeries,
  IChartApi,
  IPriceLine,
  ISeriesApi,
  Logical,
  Time,
  UTCTimestamp,
  createChart,
} from 'lightweight-charts';
import { firstValueFrom } from 'rxjs';

import { IndicatorOverlayService } from '@shared/components/indicator-picker/services/indicator-overlay.service';
import { formatIndicatorLabel } from '@shared/components/indicator-picker/utils/indicator-label.util';
import {
  strategyColor,
  strategyColorAvoiding,
} from '../../../strategies/domain/strategy-color.util';
import { partitionAttachedStrategies } from '../../utils/attached-strategies.util';
import {
  activeDocumentRules,
  toAnalysisRequest,
} from '../../../strategies/models/strategy-document.model';
import {
  collectStrategyOperands,
  type StrategyExpression,
} from '../../../strategies/domain/strategy-operands.util';
import {
  isPriceScale,
  scaleGroupOf,
  type ScaleCatalogue,
} from '../../../strategies/domain/operand-scale.util';
import { formatOperand } from '../../../strategies/domain/strategy-format.util';
import { StrategyPickerModalComponent } from '../../../strategies/components/strategy-picker-modal/strategy-picker-modal.component';
import { StrategyLibraryService } from '../../../strategies/services/strategy-library.service';
import {
  DATE_PRESETS,
  DatePreset,
  INTERVAL_LABELS,
  ExpressionRef,
  StrategyRef,
  WatchlistItem,
} from '../../models/watchlist-item.model';
import { StrategyPositionsPaneService } from '../../services/strategy-positions-pane.service';
import { StrategySignalsOverlayService } from '../../services/strategy-signals-overlay.service';
import {
  ExpressionsPaneService,
  PRICE_GROUP,
  type ExpressionLayer,
} from '../../services/expressions-pane.service';
import {
  ExpressionPickerModalComponent,
  type ExpressionRow,
} from '../../components/expression-picker-modal/expression-picker-modal.component';
import {
  toExpressionSeries,
  type ExpressionSeries,
  type RawExpressionPoint,
} from '../../utils/expression-series.util';
import { chartReadFailure, NO_CANDLES, type ChartFailure } from '../../utils/chart-failure.util';
import {
  formingCandleOpenTime,
  strategiesSignallingOnFormingCandle,
} from '../../utils/forming-candle.util';
import { mayForceRefresh } from '../../utils/forced-refresh.util';
import { candlePriceFormat } from '../../utils/candle-price-format.util';
import {
  analysisCandlesReadAt,
  formatCandlesReadAt,
  freshReadWasIgnored,
} from '../../utils/candle-age.util';
import { overlayFailureReason } from '../../utils/overlay-failure.util';
import type { ChartSide } from '../../utils/chart-merge.util';
import { conflictLinesOf } from '../../utils/chart-sync-status.util';
import { ChartConflictBannerComponent } from '../../components/chart-conflict-banner/chart-conflict-banner.component';
import { WatchlistSyncService } from '../../services/watchlist-sync.service';
import { WatchlistService } from '../../services/watchlist.service';
import {
  BacktestReportModalComponent,
  type BacktestFocus,
} from '../../components/backtest-report-modal/backtest-report-modal.component';
import {
  backtestLimits,
  blockOrderKinds,
  blockSides,
  type BlockOrderKinds,
  drawdownWindow,
  formatDuration,
  formatPercent,
  holdGap,
  lateStartLines,
  measuredSpan,
  percentTone,
  statsOf,
  tradeFocusRange,
} from '../../utils/backtest-display.util';
import { mapIndicatorSeriesById } from '../../utils/indicator-series-map.util';
import type { StrategySignalLayer } from '../../utils/strategy-markers.util';
import { heldPositionsOf } from '../../utils/held-positions.util';
import {
  botPairBacktestFromUser,
  type BotPairBacktest,
  type BotPairBacktestResolution,
} from '../../utils/bot-pair-backtest.util';
import { candleSlot } from '../../utils/candle-slot.util';
import { isNewerThanThisBuild, type WatchlistItemChanges } from '../../utils/watchlist-store.util';
import {
  isTrailingStop,
  pinToPane,
  trailingChartMark,
  trailingStart,
  trailingStopView,
  type TrailingChartMark,
  type TrailingStart,
} from '../../../open-orders/trailing-stop-view.util';
import {
  endedTrailingStaircase,
  trailingStaircaseOf,
  type StaircaseCandle,
  type StaircaseStep,
} from '../../../open-orders/trailing-stop-staircase.util';

/** Ce que chaque lecture du compte dessine, pour dire laquelle manque. */
const ACCOUNT_SOURCE_LABELS: Record<HLCacheSource, string> = {
  openOrders: 'open orders',
  historicalOrders: 'order lines',
  fills: 'fills',
  protocolName: 'the name Hyperliquid gives this pair',
};

/** Une stratégie backtestée sur la fenêtre courante : ses marqueurs, plus son rapport. */
interface StrategyRunResult extends StrategySignalLayer {
  /** Calculé par le bot sur la fenêtre affichée — jamais recalculé ici. */
  report: BacktestReport;
  /**
   * Côtés sur lesquels le bloc **envoyé** peut tenir une position (`blockSides`). Lus sur ce qui
   * est parti, et non sur la bibliothèque relue après coup : une paire du bot n'y est pas, et un
   * document édité entre-temps décrirait un autre backtest.
   */
  sides: PositionSide[];
  /** Les ordres que le bloc envoyé pose, par sorte (`blockOrderKinds`). Voir la modale du rapport. */
  orders: BlockOrderKinds;
  /** Le bloc envoyé : l'explication d'un trade pose ses traces sur ses règles. */
  strategy: IExchangeStrategy;
  /**
   * La requête qui a produit ce rapport, **sans `fresh`** : l'explication d'un trade la rejoue telle
   * quelle (`POST /analysis/explain`), et le moindre champ changé changerait les bougies rejouées.
   */
  request: Omit<AnalysisRequest, 'fresh'>;
}

/** Un élément de `AnalysisRequest.strategies`. */
type AnalysisStrategyRequest = NonNullable<AnalysisRequest['strategies']>[number];

/** Ce qu'une analyse emporte : voir `askedOfBot`. */
interface AskedOfBot {
  indicators: ActiveIndicator[];
  strategies: AnalysisStrategyRequest[];
  expressions: StrategyExpression[];
}

@Component({
  selector: 'app-watchlist-detail',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    FormsModule,
    IonButton,
    IonSkeletonText,
    IonIcon,
    IonChip,
    IonBadge,
    RefreshableLayoutComponent,
    ChartConflictBannerComponent,
    NoticeComponent,
  ],
  providers: [
    IndicatorOverlayService,
    StrategySignalsOverlayService,
    StrategyPositionsPaneService,
    ExpressionsPaneService,
  ],
  templateUrl: './watchlist-detail.page.html',
  styleUrls: ['./watchlist-detail.page.scss'],
})
export class WatchlistDetailPage implements OnInit, OnDestroy {
  private readonly hlCandle = inject(HyperliquidCandleService);
  private readonly hlCache = inject(HyperliquidCacheService);
  private readonly hlMarket = inject(HyperliquidMarketService);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly lifecycle = inject(AppLifecycleService);
  private readonly botService = inject(BotService);
  private readonly chartAnalysis = inject(ChartAnalysisService);
  private readonly indicatorOverlay = inject(IndicatorOverlayService);
  private readonly strategySignals = inject(StrategySignalsOverlayService);
  private readonly strategyPositions = inject(StrategyPositionsPaneService);
  private readonly expressionsPane = inject(ExpressionsPaneService);
  private readonly modalCtrl = inject(ModalController);
  private readonly toastCtrl = inject(ToastController);
  private readonly watchlistService = inject(WatchlistService);
  private readonly watchlistSync = inject(WatchlistSyncService);
  /**
   * La paire dont la page a dit l'ouverture à la synchronisation : un passage n'écrit pas ce chart
   * tant qu'elle vit, puisque ses gestes réécrivent les listes lues à l'ouverture (étape 5d).
   */
  private openedCoin: string | null = null;
  private readonly strategyLibrary = inject(StrategyLibraryService);
  private readonly userService = inject(UserService);
  private readonly locale = inject(LOCALE_ID);

  // ── View refs ──────────────────────────────────────────────────────────────
  readonly chartEl = viewChild<ElementRef<HTMLDivElement>>('chartEl');
  readonly overlayEl = viewChild<ElementRef<HTMLCanvasElement>>('overlayEl');

  // ── UI state ───────────────────────────────────────────────────────────────
  /**
   * La paire affichée, dans la watchlist ou non : seule une paire de la watchlist enregistre sa
   * configuration (`persistLayout`).
   */
  readonly coin = signal<string | null>(null);
  loading = signal(true);
  /** Pourquoi le chart n'a aucune bougie à montrer, ou `null`. Voir `failChart`. */
  readonly chartFailure = signal<ChartFailure | null>(null);
  readonly hasError = computed(() => this.chartFailure() !== null);
  currentPrice = signal<string>('—');
  priceChange = signal<number>(0);
  priceChangeAbs = signal<string>('—');
  backHref = signal('/secure/watchlist');
  selectedInterval = signal<CandleInterval>('1h');
  selectedPreset = signal<DatePreset>(DATE_PRESETS[1]);
  coinTitle = signal<string>('—');

  /**
   * Les ordres et les exécutions de **cette** paire, ou `null`. Le cache ne sélectionne qu'une paire, et
   * plusieurs charts vivent dans la pile Ionic : ce qu'il rend peut être à un autre, et ne se dessine pas ici.
   */
  readonly coinSnapshot = computed(() => {
    const snapshot = this.hlCache.coinSnapshot();
    return snapshot?.coin === this.coin() ? snapshot : null;
  });

  /** La page a demandé sa paire au cache au moins une fois : avant, l'absence d'ordres n'est qu'une attente. */
  private readonly accountPairAsked = signal(false);

  /**
   * Le cache ne tient pas la paire de ce chart : il refuse celle dont il ne sait pas où lire les ordres (un
   * outcome). Un chart sans ordres se lit « aucun ordre » : le manque se dit.
   */
  readonly accountPairNotRead = computed(
    () => this.accountPairAsked() && this.coinSnapshot() === null,
  );

  /**
   * Les lectures du compte en échec, nommées. Sans elles le chart reste sans lignes d'ordres ni points
   * d'exécution, ce qui se lit « aucun ordre » : la panne doit se dire là où le manque se voit.
   */
  readonly accountReadFailures = computed(() =>
    this.hlCache
      .failures()
      .map((source) => ACCOUNT_SOURCE_LABELS[source])
      .join(', '),
  );

  /**
   * L'heure de lecture des bougies affichées (« 21:45:12 », derrière une horloge), ou `null` tant qu'elle
   * est inconnue.
   * Le cache sert des bougies jusqu'à un quart d'intervalle : c'est le compromis choisi, et il se voit.
   * Voir candle-age.util.ts.
   */
  readonly candlesAsOf = signal<string | null>(null);

  /**
   * Ce que l'heure des bougies a de suspect : le bot ne l'a pas dite, ou un rafraîchissement forcé a été
   * servi depuis un cache. Sans ce message, le bouton afficherait des bougies anciennes comme neuves.
   */
  readonly candlesAgeNotice = signal<string | null>(null);

  readonly presets = DATE_PRESETS;
  readonly intervals = CANDLE_INTERVALS;
  readonly intervalLabels = INTERVAL_LABELS;

  fetchFn = signal<() => Promise<void>>(async () => {});

  /**
   * Le tirer-pour-rafraîchir fait la même chose que le bouton : un rafraîchissement forcé. Les deux gestes
   * disent la même chose, et un tirer qui servirait le cache ne rafraîchirait rien.
   */
  readonly forcedFetchFn = () => this.buildFetchFn({ force: true })();

  /** Date du dernier rafraîchissement qui a passé les caches — voir `mayForceRefresh`. */
  private lastForcedAt: number | null = null;

  private readonly onMouseUp = () => this.scheduleOverlayDraw();
  private readonly onTouchEnd = () => this.scheduleOverlayDraw();

  private appReady = false;
  /** La page est quittée : restée dans la pile, ou bientôt détruite. */
  private offScreen = false;

  // ── Chart internals ────────────────────────────────────────────────────────
  private chart?: IChartApi;
  private candleSeries?: ISeriesApi<'Candlestick'>;
  private volumeSeries?: ISeriesApi<'Histogram'>;
  private resizeObserver?: ResizeObserver;
  private lastCandles: CandleSnapshot[] = [];
  /**
   * Le numéro du dernier chargement lancé. Une réponse qui ne le porte plus ne
   * peint rien.
   *
   * ⚠️ Sans lui, **la réponse d'un intervalle qu'on vient de quitter écrasait
   * celle qu'on attend**. Tracé le 2026-10-14 en enchaînant 1H puis 4H :
   *
   * ```
   * setData 253 bougies  interval='4h'   <- la réponse du 1H, posée après coup
   * render  31 signaux   interval='4h'
   * setData 127 bougies  interval='4h'   <- la réponse du 4H
   * render  11 signaux   interval='4h'
   * ```
   *
   * La requête du 1 h est la plus lourde (253 bougies contre 127) : elle revient
   * donc souvent **en dernier**, et c'est elle qui gagne. Les marqueurs posés
   * sont alors ceux du 1 h sur des bougies de 4 h — des horaires impairs qui ne
   * tombent sur aucune bougie, donc **aucune flèche à l'écran**. Depuis 2H, seuls
   * les signaux tombant sur un multiple de 4 h survivaient : une seule paire.
   */
  private loadToken = 0;
  private displayRangeStart = 0;
  /**
   * La plage que l'app **demande** au chart, en millisecondes.
   *
   * ⚠️ Elle existe parce que `renderCandles` posait un `fitContent()` dans un
   * `requestAnimationFrame`, qui s'exécutait **après** le `setVisibleRange` de
   * l'appelant et l'effaçait. Tracé le 2026-10-14 sur un changement
   * d'intervalle : `fitContent` à t+0, `setVisibleRange` à t+1, `fitContent` à
   * t+6. Le chart montrait donc toujours la série **amorçage compris** — en 4 h,
   * trois semaines pour une plage « 1W » — et avec elle des flèches d'entrée et
   * de sortie qu'aucun chiffre de la modale ne compte.
   *
   * `null` tant qu'aucune plage n'a été demandée : le chart se cale alors sur
   * son contenu, comme avant.
   */
  private requestedRange: { from: number; to: number } | null = null;

  // ── Indicators ────────────────────────────────────────────────────────
  activeIndicators = signal<ActiveIndicator[]>([]);
  /** Références vers la bibliothèque, jamais des copies — voir `StrategyRef`. */
  strategyRefs = signal<StrategyRef[]>([]);

  /** Résultats du dernier backtest, par id de stratégie. */
  private readonly strategyResults = signal<Map<string, StrategyRunResult>>(new Map());

  /**
   * La paire du bot ouverte depuis Bot Strategies (`?botPair=<exchange>`), ou `null`.
   *
   * Pas une référence de la watchlist : rien n'est enregistré, et elle disparaît avec la page —
   * voir bot-pair-backtest.util.ts. La détacher ne retire pas `botPair` de l'URL : un retour sur
   * la même entrée d'historique la relirait, ce qui est bien ce qu'on y avait demandé.
   */
  readonly botPair = signal<BotPairBacktest | null>(null);
  readonly botPairVisible = signal(true);
  /** Pourquoi la paire demandée n'est pas backtestée, dit sous la bande — jamais tu. */
  readonly botPairRefusal = signal<string | null>(null);

  /**
   * Pourquoi la configuration de ce chart ne s'enregistre pas, dit sous la bande, ou `null`.
   *
   * Deux causes : la watchlist n'a pas pu être relue (une forme que ce build ne connaît pas), ou ce
   * chart vient d'un build plus récent (`isNewerThanThisBuild`). Dans le second cas, sa configuration
   * n'est même pas lue : l'interpréter avec un modèle plus ancien pourrait la mal afficher, et la
   * réécrire perdrait ce que ce build ignore. On voit les bougies, on peut ajouter des indicateurs le
   * temps de la visite, et rien n'est écrit.
   */
  readonly layoutNotSaved = signal<string | null>(null);

  /**
   * Ce que ce chart et le compte disent différemment, une phrase par conflit : tant qu'il y en a, le
   * chart n'est pas envoyé, et le bandeau demande lequel garder (étape 5e). Un passage n'écrit pas un
   * chart ouvert : la liste ne change ici que par un geste, qui peut aussi régler un conflit.
   */
  readonly conflicts = computed(() => {
    const coin = this.coin();
    const watchlist = this.watchlistService.watchlist();
    if (coin === null || watchlist === null) return [];
    return conflictLinesOf(
      watchlist,
      coin,
      (id) => this.strategyLibrary.getById(id)?.name,
      (id) => this.availableExpressions().find((row) => row.id === id)?.label,
    );
  });

  /** Le choix d'un conflit en train de s'écrire, ou `null`. */
  private readonly settling = signal<Promise<void> | null>(null);
  readonly settlingConflict = computed(() => this.settling() !== null);

  /**
   * La paire, quand l'intervalle affiché n'est pas le sien : elle n'est alors **pas** envoyée. La
   * même stratégie sur d'autres bougies est une autre stratégie, et son chiffre ne dirait rien de
   * ce que le bot fait.
   */
  /**
   * Sa couleur évite celles des stratégies attachées : voir `strategyColorAvoiding`. Recalculée à
   * chaque attachement, qui relance de toute façon le backtest.
   */
  readonly botPairColor = computed(() => {
    const pair = this.botPair();
    if (!pair) return null;
    return strategyColorAvoiding(
      pair.id,
      this.strategyRefs().map((ref) => strategyColor(ref.strategyId)),
    );
  });

  readonly botPairOffInterval = computed(() => {
    const pair = this.botPair();
    return pair && pair.interval !== this.selectedInterval() ? pair : null;
  });

  /**
   * Le bilan chiffré s'ouvre à la demande. Le panneau de positions montre déjà
   * l'essentiel en un coup d'œil ; garder quatre chiffres par stratégie
   * affichés en permanence coûterait de la hauteur sur un écran de téléphone.
   */
  readonly showBacktest = signal(false);

  /**
   * Ce que le chart et le bandeau affichent : les stratégies visibles dont un
   * résultat est connu. Une référence orpheline (stratégie supprimée de la
   * bibliothèque) n'y figure pas, mais reste listée dans les chips pour que
   * l'utilisateur puisse la détacher.
   */
  readonly visibleStrategyResults = computed(() => {
    const results = this.strategyResults();
    const pair = this.botPair();
    // La paire du bot d'abord : c'est elle qu'on est venu voir.
    const ids = [
      ...(pair && this.botPairVisible() ? [pair.id] : []),
      ...this.strategyRefs()
        .filter((ref) => ref.visible)
        .map((ref) => ref.strategyId),
    ];
    return ids.map((id) => results.get(id)).filter((result) => result !== undefined);
  });

  /**
   * `openTime` de la dernière bougie du backtest si elle était encore en cours
   * au retour de la réponse — voir forming-candle.util.ts. Figé à ce moment : si
   * la bougie se ferme pendant que la page reste ouverte, le signalement persiste
   * jusqu'au rechargement suivant, ce qui pèche du côté sûr.
   */
  private readonly formingOpenTime = signal<number | null>(null);

  /** Stratégies visibles dont un signal tombe sur cette bougie en cours. */
  readonly provisionalSignalNames = computed(() =>
    strategiesSignallingOnFormingCandle(this.visibleStrategyResults(), this.formingOpenTime()).join(
      ', ',
    ),
  );
  indicatorsMeta = signal<IndicatorMetadata[]>([]);
  private indicatorSeriesCache = new Map<string, { time: number; value: number }[]>();

  // ── Expressions ────────────────────────────────────────────────────────────

  /**
   * Expressions attachées. Ce sont des opérandes de règles, pas des courbes
   * libres : la liste de ce qu'on peut tracer se déduit des stratégies
   * attachées, et une expression dont la stratégie a été détachée disparaît
   * d'elle-même de `availableExpressions`.
   *
   * Même patron que les indicateurs et les stratégies : la requête porte tout
   * ce qui est attaché, la visibilité ne fait que filtrer l'affichage — ce qui
   * rend le basculement instantané.
   */
  readonly expressionRefs = signal<ExpressionRef[]>([]);
  private readonly expressionSeriesCache = signal<Map<string, ExpressionSeries>>(new Map());

  /** Dernier motif annoncé, et le toast qui le porte — voir `notifyOverlaysUnavailable`. */
  private announcedFailure: string | null = null;
  private failureToast: HTMLIonToastElement | null = null;

  /**
   * Même garde-fou, pour un état distinct : la configuration du chart ne
   * s'enregistre plus.
   *
   * Un drapeau séparé de `announcedFailure` et non partagé avec lui : les deux
   * états peuvent être vrais en même temps, et les confondre ferait taire l'un
   * parce que l'autre vient de parler. Remis à faux dès qu'une écriture passe,
   * pour qu'une panne ultérieure ait de nouveau le droit de se faire entendre.
   */
  private announcedSaveFailure = false;
  private saveToast: HTMLIonToastElement | null = null;

  /**
   * Ce que le catalogue du bot sait dire de l'échelle d'un opérande — servi par
   * `/exchanges/meta`, jamais dérivé d'un registre compilé.
   */
  private readonly scaleCatalogue = computed<ScaleCatalogue>(() => {
    const indicators = this.botService.indicators();
    const transforms = this.botService.transforms();

    return {
      indicatorOverlay: (name) => indicators.find((meta) => meta.name === name)?.overlay,
      transformOutputScale: (kind) => transforms.find((meta) => meta.kind === kind)?.outputScale,
    };
  });

  /**
   * Tout ce que les stratégies attachées comparent, dédupliqué.
   *
   * Le même `EMA(9)` employé par deux stratégies est une seule courbe : c'est
   * la même série, la tracer deux fois n'apprendrait rien et doublerait le
   * calcul demandé au bot.
   */
  private readonly collectedExpressions = computed(() => {
    const catalogue = this.scaleCatalogue();
    const collected = new Map<string, StrategyExpression & { sources: string[] }>();

    for (const ref of this.strategyRefs()) {
      const document = this.strategyLibrary.getById(ref.strategyId);
      if (!document) continue;

      // Les seuls côtés allumés : ceux que le backtest évalue. Tracer les opérandes de règles
      // éteintes montrerait des courbes qu'aucun signal du chart n'utilise.
      for (const expression of collectStrategyOperands(activeDocumentRules(document), catalogue)) {
        const source = `${document.name} · ${expression.branches.join(', ')}`;
        const existing = collected.get(expression.id);

        if (existing) {
          if (!existing.sources.includes(source)) existing.sources.push(source);
          continue;
        }

        collected.set(expression.id, { ...expression, sources: [source] });
      }
    }

    return [...collected.values()];
  });

  /** Les mêmes, mises en forme pour le sélecteur et les puces. */
  readonly availableExpressions = computed<ExpressionRow[]>(() =>
    this.collectedExpressions().map((expression) => ({
      id: expression.id,
      label: formatOperand(expression.operand),
      detail: expression.sources.join(' — '),
      placement: isPriceScale(expression.scale) ? 'On the price chart' : 'Own pane',
      sound: expression.sound,
      color: strategyColor(expression.id),
    })),
  );

  /**
   * Opérandes à demander au bot : tout ce qui est attaché, visible ou non.
   *
   * Les opérandes malformés sont écartés. `POST /analysis` valide
   * `expressions[]` en bloc et rejette **toute la requête** si l'un d'eux est
   * incohérent — mesuré : une expression fautive faisait disparaître les
   * indicateurs du chart, qui n'y étaient pour rien. Ils restent listés et
   * marqués dans le sélecteur, jamais escamotés.
   */
  private attachedExpressions() {
    const attached = new Set(this.expressionRefs().map((ref) => ref.id));
    return this.collectedExpressions().filter(
      (expression) => attached.has(expression.id) && expression.sound,
    );
  }

  // ── Overlay internals ──────────────────────────────────────────────────────
  private overlayCtx?: CanvasRenderingContext2D;
  private animFrame?: number;
  private priceLines: IPriceLine[] = [];

  // ── Colors ─────────────────────────────────────────────────────────────────
  private readonly COLOR_BUY = '#2dd36f';
  private readonly COLOR_SELL = '#eb445a';
  private readonly COLOR_TPSL = '#f4a261';
  /** Un trailing stop en attente d'activation : ni stop ni entrée encore. Texte noir dessus : 7,0:1. */
  private readonly COLOR_WAITING = '#92949c';

  constructor() {
    addIcons({
      calendarOutline,
      timeOutline,
      refreshOutline,
      receiptOutline,
      addOutline,
      closeCircle,
      createOutline,
      statsChartOutline,
      chevronForwardOutline,
      chevronUpOutline,
      alertCircleOutline,
    });

    const state = window.history.state as { backHref?: string };
    if (state?.backHref) this.backHref.set(state.backHref);

    // Construit le chart dès que l'élément DOM est disponible
    effect(() => {
      const el = this.chartEl()?.nativeElement;
      if (!el || this.chart) return;
      untracked(() => this.buildChart(el));
    });

    // Au retour au premier plan : les bougies (depuis les caches), et les ordres du compte — un ordre
    // posé entre-temps par le bot ou par l'interface d'Hyperliquid n'est passé par aucune écriture de
    // cette app. Relecture non forcée : au plus une par minute.
    effect(() => {
      this.lifecycle.foregroundCount();
      untracked(() => {
        if (!this.appReady) return;
        this.hlCache.reloadAll();
        this.fetchFn.set(this.buildFetchFn());
      });
    });

    // Redessine l'overlay quand le snapshot change (nouvel ordre, fill exécuté…)
    effect(() => {
      this.coinSnapshot();
      untracked(() => this.scheduleOverlayDraw());
    });
  }

  // ── Lifecycle ──────────────────────────────────────────────────────────────

  async ngOnInit(): Promise<void> {
    const coin = this.route.snapshot.paramMap.get('coin');
    if (!coin) {
      this.router.navigate(['/secure/watchlist']);
      return;
    }

    const rawInterval =
      this.route.snapshot.paramMap.get('interval') ||
      this.route.snapshot.queryParamMap.get('interval');
    const interval: CandleInterval = CANDLE_INTERVALS.includes(rawInterval as CandleInterval)
      ? (rawInterval as CandleInterval)
      : '1h';

    this.coin.set(coin);
    this.selectedInterval.set(interval);

    // Avant de lire la configuration : un passage qui écrirait ce chart ensuite perdrait ce que la
    // page en a lu, au premier geste.
    this.watchlistSync.chartOpened(coin);
    this.openedCoin = coin;

    try {
      await this.watchlistService.load();
    } catch (error) {
      // Le chart s'ouvre quand même, sans configuration : les bougies ne dépendent pas d'elle.
      console.error('[WatchlistDetail] watchlist not read', error);
      const reason = error instanceof Error ? error.message : 'unknown error';
      this.layoutNotSaved.set(
        `the watchlist could not be read (${reason}). Changes to this chart are not saved.`,
      );
    }
    const existing = this.watchlistService.getByCoin(coin);
    if (existing && isNewerThanThisBuild(existing)) {
      // Un intervalle que ce build ne connaît pas ne se trace pas : le chart garde celui de l'adresse.
      if (CANDLE_INTERVALS.includes(existing.interval)) {
        this.selectedInterval.set(existing.interval);
      }
      this.layoutNotSaved.set(
        'this chart was saved by a newer version of the app. Its indicators and strategies are not ' +
          'shown, and changes made here are not saved. Update the app.',
      );
    } else if (existing) {
      this.takeStored(existing);
    }

    // Les références ci-dessus ne veulent rien dire tant que la bibliothèque
    // n'est pas chargée : c'est elle qui porte les règles à backtester.
    await this.strategyLibrary.load();

    // Avant le premier chargement : la paire impose son intervalle, et le
    // backtest qu'on est venu voir doit partir avec la première requête.
    const botPairExchange = this.route.snapshot.queryParamMap.get('botPair');
    if (botPairExchange) await this.openBotPair(botPairExchange, coin);

    // Quittée pendant les attentes ci-dessus, la page prendrait la place du chart qu'on regarde : elle
    // demandera sa paire en revenant.
    if (!this.offScreen) this.readAccountPair(coin);

    this.fetchFn.set(this.buildFetchFn());
    this.appReady = true;

    this.hlMarket.resolveCoin(coin).subscribe((name) => this.coinTitle.set(name));
  }

  /**
   * Prend la configuration rangée de ce chart, à l'ouverture et quand le choix d'un conflit l'a
   * changée. Chaque geste réécrit ensuite ces listes entières (`persistLayout`) : en garder
   * d'anciennes effacerait au premier geste ce qui vient d'être rangé.
   */
  private takeStored(stored: WatchlistItem): void {
    this.selectedInterval.set(stored.interval);
    this.activeIndicators.set(stored.layout.activeIndicators);
    this.strategyRefs.set(stored.layout.strategyRefs);
    this.expressionRefs.set(stored.layout.expressionRefs);
  }

  /**
   * Relit la paire dans le compte plutôt que de la faire passer par l'URL : ce qui est backtesté
   * est ce que le bot exécute **maintenant**, et une copie transportée par un lien vieillirait.
   */
  private async openBotPair(exchangeKey: string, coin: string): Promise<void> {
    let resolution: BotPairBacktestResolution;
    try {
      const user = await firstValueFrom(this.userService.getMe());
      resolution = botPairBacktestFromUser(user, exchangeKey, coin);
    } catch {
      resolution = {
        kind: 'refused',
        reason: 'the bot settings could not be read from the user service.',
      };
    }

    if (resolution.kind === 'refused') {
      this.botPairRefusal.set(resolution.reason);
      return;
    }

    this.botPair.set(resolution.backtest);
    this.selectedInterval.set(resolution.backtest.interval);
    // On est venu pour ces chiffres : les cacher derrière un bouton de plus n'apprendrait rien.
    this.showBacktest.set(true);
  }

  /**
   * La page reparaît après une autre de la pile — typiquement Open Orders, où l'on vient de lire des
   * ordres que le chart doit aussi montrer. Les écritures faites depuis l'app ont déjà fait relire
   * (`AccountActivityService`) ; celle-ci rattrape le reste, au plus une fois par minute. Les bougies ne
   * sont pas relues : rien de ce qu'on fait ailleurs ne les change.
   *
   * `ngOnInit` ne rejoue pas : sans redemander sa paire ici, le chart portait les ordres et le badge du
   * dernier chart ouvert (2026-12-22).
   */
  ionViewWillEnter(): void {
    this.offScreen = false;
    const coin = this.coin();
    if (!this.appReady || coin === null) return;
    this.readAccountPair(coin);
  }

  ionViewWillLeave(): void {
    this.offScreen = true;
  }

  /**
   * Fait de `coin` la paire du cache, avec le dex et la période d'exécutions de ce chart. Une source n'est
   * relue que si l'un des deux change, ou si la dernière lecture a plus d'une minute.
   */
  private readAccountPair(coin: string): void {
    this.hlCache.selectCoinWithConfig(coin, { fillsLookbackDays: this.selectedPreset().days });
    this.hlCache.reloadAll();
    this.accountPairAsked.set(true);
  }

  ngOnDestroy(): void {
    // Les gestes de la visite partent maintenant, en un envoi.
    if (this.openedCoin !== null) this.watchlistSync.chartClosed(this.openedCoin);
    const el = this.chartEl()?.nativeElement;
    if (el) {
      el.removeEventListener('mouseup', this.onMouseUp);
      el.removeEventListener('touchend', this.onTouchEnd);
    }
    this.resizeObserver?.disconnect();
    // Une réponse encore en route est celle d'un chart qu'on a quitté : elle ne le repeint pas, et un échec
    // du bot ne redemande pas de bougies à Hyperliquid.
    this.loadToken++;
    // Les surcouches d'abord, le chart ensuite : détruit, tout appel qui l'atteint redessine un canvas
    // libéré, et lightweight-charts lève « Object is disposed ». `strategySignals.reset()` en est un.
    this.clearOverlay();
    this.indicatorOverlay.reset();
    this.strategySignals.reset();
    this.strategyPositions.reset();
    this.expressionsPane.reset();
    this.chart?.remove();
    void this.dismissFailureToast();
    void this.dismissSaveToast();
    this.indicatorSeriesCache.clear();
    this.expressionSeriesCache.set(new Map());
    this.lastCandles = [];
    cancelAnimationFrame(this.animFrame!);
  }

  // ── Fetch candles ──────────────────────────────────────────────────────────

  /**
   * Le chargement du chart. `force` passe les caches — bougies du mobile, bougies du bot, ordres et
   * fills du compte — pour le bouton et le tirer-pour-rafraîchir ; tout le reste (changement
   * d'intervalle, retour au premier plan) sert depuis les caches, au prix de données un peu anciennes.
   *
   * Le forçage ne vaut que **pour le premier appel** de la fonction rendue : `RefreshableLayoutComponent`
   * rappelle la même fonction au retour au premier plan, et ce rappel n'a pas à passer les caches.
   */
  private buildFetchFn({ force = false }: { force?: boolean } = {}) {
    let forceOnce = force;

    return async () => {
      const coin = this.coin();
      if (!coin) return;

      const now = Date.now();
      const fresh =
        forceOnce &&
        mayForceRefresh(
          now,
          this.lastForcedAt,
          this.hasError() || this.hlCache.failures().length > 0,
        );
      forceOnce = false;
      if (fresh) {
        this.lastForcedAt = now;
        this.hlCache.reloadAll(true);
      }

      this.loading.set(true);
      this.chartFailure.set(null);
      this.candlesAgeNotice.set(null);

      const token = ++this.loadToken;
      const preset = this.selectedPreset();
      const endTime = Date.now();
      /**
       * Calé sur la grille de l'intervalle, et pas seulement pour la propreté de
       * la date affichée : la fenêtre se calculait à la seconde, donc sa
       * première bougie changeait à l'instant où l'horloge franchissait une
       * ouverture — et le **prix de référence de l'achat-conservation** avec
       * elle. Voir `snapToCandleGrid`, qui porte la mesure.
       */
      const startTime = snapToCandleGrid(
        endTime - preset.days * 86_400_000,
        this.selectedInterval(),
      );
      const asked = this.askedOfBot();

      try {
        if (asked !== null) {
          await this.fetchViaAnalysis(coin, startTime, endTime, token, fresh, asked);
        } else {
          await this.fetchViaCandles(coin, startTime, endTime, token, fresh);
        }
      } catch (error) {
        if (token === this.loadToken) {
          // L'écran dit la raison en une phrase ; la cause entière est ici.
          console.error('[WatchlistDetail] chart not loaded', error);
          this.failChart(chartReadFailure(error));
        }
      } finally {
        // Un chargement périmé ne rend pas la main à l'écran : le suivant est
        // encore en cours, et éteindre le voile ferait croire qu'il a fini.
        if (token === this.loadToken) this.loading.set(false);
      }
    };
  }

  /**
   * Ce que ce chart demande au bot : tout ce qui est attaché, visible ou non. `null` : rien, et les
   * bougies nues suffisent.
   *
   * Le choix de la route se lit sur la requête elle-même. Une condition écrite à part la doublait, et s'en
   * était écartée deux fois (2026-12-25) : elle ignorait la paire du bot, dont le backtest n'était jamais
   * demandé quand elle était seule, et elle jugeait la visibilité, donc un indicateur masqué pendant un
   * changement d'intervalle ne se traçait plus une fois réaffiché, sa puce pourtant allumée.
   */
  private askedOfBot(): AskedOfBot | null {
    const indicators = this.activeIndicators();
    // Une stratégie sans côté à évaluer fait rejeter la requête d'analyse
    // ENTIÈRE (`collectExecutableStrategyRulesIssues` côté serveur), donc
    // emporterait aussi les indicateurs. On ne joint que celles qui passent la
    // validation locale — et les autres sont **marquées** dans la bande de
    // puces, depuis la même partition (attached-strategies.util.ts) : elles
    // restaient jusqu'ici attachées, pas envoyées, et sans un mot.
    // La paire du bot ne part qu'à son intervalle : voir `botPairOffInterval`.
    const pair = this.botPair();
    const strategies: AnalysisStrategyRequest[] = [
      ...(pair && pair.interval === this.selectedInterval()
        ? [{ id: pair.id, name: pair.name, strategy: pair.strategy }]
        : []),
      ...this.attachedPartition().evaluated.map(toAnalysisRequest),
    ];
    const expressions = this.attachedExpressions();

    const nothing = indicators.length + strategies.length + expressions.length === 0;
    return nothing ? null : { indicators, strategies, expressions };
  }

  private async fetchViaAnalysis(
    coin: string,
    displayStartTime: number,
    endTime: number,
    token: number,
    fresh: boolean,
    { indicators: active, strategies, expressions }: AskedOfBot,
  ): Promise<void> {
    // Lu une fois : la bougie en cours se juge sur l'intervalle demandé, pas sur
    // celui qu'un changement pendant l'appel aurait mis à la place.
    const interval = this.selectedInterval();

    /**
     * Trois intervalles d'Hyperliquid n'ont aucun code `/analysis` : 8h, 12h et
     * 3d. On ne demande donc rien, plutôt que de demander **une heure** sous leur
     * nom — ce que faisait le repli de `toChartInterval` jusqu'au 2026-10-14,
     * avec un `console.warn` pour seule trace et 253 bougies d'une heure à
     * l'écran sous une étiquette 8H.
     *
     * Le chart reste utile : `fetchViaCandles` demande les vraies bougies de
     * l'intervalle, qu'Hyperliquid sert bien. Ce sont les surcouches qui
     * manquent, et le toast le dit — la même annonce que pour une panne du bot,
     * parce que du point de vue de l'écran c'est le même état.
     */
    const chartInterval = chartIntervalFor(interval);
    if (chartInterval === null) {
      if (await this.fetchViaCandles(coin, displayStartTime, endTime, token, fresh)) {
        await this.notifyOverlaysUnavailable(
          `the bot cannot analyse ${INTERVAL_LABELS[interval]} candles.`,
        );
      }
      return;
    }

    // Le bot transmet `symbol` tel quel à Hyperliquid, qui ne connaît une paire spot que sous son nom de
    // protocole : sous `HYPE/USDC`, la lecture échoue et le bot la relance deux fois à 60 s d'écart. Hors du
    // `try` : un nom qu'on n'a pas pu lire n'est pas une panne du service d'analyse.
    const symbol = await firstValueFrom(this.hlMarket.resolveToProtocolName(coin));

    const request: AnalysisRequest = {
      symbol,
      interval: chartInterval,
      // Début de la fenêtre à AFFICHER, jamais une valeur pré-paddée : le
      // serveur recule lui-même `startTime` du warm-up nécessaire
      // (`AnalysisService.padStartTimeForWarmup`), en s'appuyant sur un registre
      // de périodes qui peut évoluer sans ce build. Le client qui recalculait sa
      // propre marge ici ajoutait la sienne par-dessus.
      startTime: displayStartTime,
      endTime,
      indicators: active.map((i) => i.request),
      strategies: strategies.length > 0 ? strategies : undefined,
      // `id` explicite, jamais dérivé côté serveur : voir l'en-tête de
      // strategy-operands.util.ts. La clé de réponse est celle qu'on a choisie,
      // donc retrouvable quoi qu'il advienne des défauts du catalogue.
      expressions:
        expressions.length > 0
          ? expressions.map(({ id, operand }) => ({ id, operand }))
          : undefined,
    };

    try {
      const res = await firstValueFrom(this.chartAnalysis.analyze(request, { fresh }));
      const receivedAt = Date.now();

      // Une réponse qui n'est plus celle qu'on attend ne peint rien : voir
      // `loadToken`. Elle est simplement abandonnée — pas d'erreur, rien n'a
      // échoué, c'est l'écran qui est passé à autre chose. Avant toute autre
      // lecture : vide, elle posait une erreur sur le chart qui l'a remplacée.
      if (token !== this.loadToken) return;

      if (!res.candles.length) {
        this.failChart(NO_CANDLES);
        return;
      }

      // Les surcouches sont revenues : le prochain échec, même identique, aura
      // de nouveau le droit de se faire entendre.
      this.announcedFailure = null;

      const candles = this.toCandleSnapshots(res.candles);
      this.lastCandles = candles;
      this.displayRangeStart = displayStartTime;
      // La fenêtre demandée, et non la série reçue : le bot ajoute devant les
      // bougies d'amorçage dont les indicateurs ont besoin, et les montrer
      // ferait lire des entrées et des sorties qu'aucun chiffre ne compte.
      this.requestedRange = { from: displayStartTime, to: endTime };

      this.renderCandles(candles);
      this.computeStats(candles.filter((c) => c.t >= displayStartTime));
      this.showCandlesReadAt(
        analysisCandlesReadAt(receivedAt, res.candlesAgeMs),
        fresh,
        receivedAt,
      );
      this.cacheIndicatorSeries(res, active);
      this.applyIndicatorVisibility();
      this.formingOpenTime.set(
        formingCandleOpenTime(
          res.candles.at(-1)?.time,
          CANDLE_INTERVAL_MINUTES[interval] * 60_000,
          Date.now(),
        ),
      );
      this.cacheStrategyResults(
        res,
        new Map(strategies.map((sent) => [sent.id, sent.strategy] as const)),
        request,
      );
      this.applyStrategyVisibility();
      this.cacheExpressionSeries(res);
      this.applyExpressionVisibility();
      this.scheduleOverlayDraw();
    } catch (error) {
      // Repli ANNONCÉ. Le chart reste utilisable en bougies nues, mais les
      // indicateurs et les signaux disparaissaient jusqu'ici sans un mot : une
      // panne du service d'analyse se lisait comme « cet indicateur ne donne
      // rien », ce qui est le pire diagnostic possible sur un outil de trading.
      if (token !== this.loadToken) return;
      if (await this.fetchViaCandles(coin, displayStartTime, endTime, token, fresh)) {
        await this.notifyOverlaysUnavailable(overlayFailureReason(error));
      }
    }
  }

  /**
   * Dit pourquoi le chart est nu, et ne se trompe pas de coupable.
   *
   * Un refus du bot n'est pas une panne : il répond, et il explique. Annoncer
   * « the analysis service did not respond » sur un `400` envoyait chercher du
   * côté du réseau un problème qui était dans la requête — exactement le genre
   * de diagnostic faux qu'on ne veut pas sur un outil de trading.
   *
   * Prend un **motif** et non une erreur depuis le 2026-10-14 : tous les chemins
   * qui laissent le chart nu ne passent pas par un rejet du bot. L'intervalle
   * que `/analysis` ne sait pas demander n'en est pas un — il n'y a aucune
   * requête, donc aucune erreur à traduire.
   */
  private async notifyOverlaysUnavailable(reason: string): Promise<void> {
    // Le même motif ne se réannonce pas. Un refus du bot est un **état** — il
    // reste vrai tant que la configuration ne change pas — alors qu'un toast
    // est fait pour un événement. Sans ce garde-fou, chaque rechargement (un
    // changement d'intervalle, un retour au premier plan) en empilait un de
    // plus : trois toasts de 6 s présentés à la suite se lisent comme un seul
    // qui ne part jamais, et finissent par masquer l'app.
    if (reason === this.announcedFailure) return;
    this.announcedFailure = reason;

    await this.dismissFailureToast();

    this.failureToast = await this.toastCtrl.create({
      message: `Chart loaded without indicators — ${reason}`,
      color: 'warning',
      duration: 6000,
    });
    await this.failureToast.present();
  }

  /**
   * Referme l'annonce en cours.
   *
   * Appelé aussi à la destruction : un toast survit à la page qui l'a créé, et
   * un message sur le chart de BTC n'a rien à faire par-dessus la watchlist.
   */
  private async dismissFailureToast(): Promise<void> {
    const toast = this.failureToast;
    this.failureToast = null;
    await toast?.dismiss();
  }

  private toCandleSnapshots(candles: AnalysisCandle[]): CandleSnapshot[] {
    return candles.map((c) => ({
      t: c.time,
      o: String(c.open),
      h: String(c.high),
      l: String(c.low),
      c: String(c.close),
      v: String(c.volume),
    })) as CandleSnapshot[];
  }

  /** Stocke les points bruts par id d'indicateur actif, sans les rendre — le rendu se fait via applyIndicatorVisibility(). */
  private cacheIndicatorSeries(res: AnalysisResponse, active: ActiveIndicator[]): void {
    this.indicatorSeriesCache = mapIndicatorSeriesById(
      res.indicators as unknown as Record<string, { time: number; value: number }[]>,
      active,
      (request) => this.botService.buildIndicatorKey(request),
    );
  }

  /**
   * Range les résultats de backtest par id de stratégie — la réponse porte
   * l'id de chacune, il n'y a donc rien à deviner sur son ordre.
   *
   * Chaque résultat se lit avec le bloc **envoyé** sous son id : ses côtés et
   * ses ordres en viennent. Un id que la requête ne portait pas n'a pas de bloc
   * auquel se rapporter ; ses côtés seraient devinés, il est donc écarté — et
   * dit dans la console, la seule trace qu'un tel écart du serveur puisse
   * laisser sans inventer d'écran pour lui.
   */
  private cacheStrategyResults(
    res: AnalysisResponse,
    sent: ReadonlyMap<string, IExchangeStrategy>,
    request: Omit<AnalysisRequest, 'fresh'>,
  ): void {
    const results = new Map<string, StrategyRunResult>();
    for (const result of res.strategies) {
      const block = sent.get(result.id);
      if (!block) {
        console.error(
          `[watchlist] /analysis answered for strategy "${result.id}", which the request did not carry: result ignored.`,
        );
        continue;
      }
      results.set(result.id, {
        strategyId: result.id,
        name: result.name,
        color:
          result.id === this.botPair()?.id
            ? (this.botPairColor() ?? strategyColor(result.id))
            : strategyColor(result.id),
        signals: result.signals,
        positions: heldPositionsOf(result.report),
        report: result.report,
        sides: blockSides(block),
        orders: blockOrderKinds(block),
        strategy: block,
        request,
      });
    }
    this.strategyResults.set(results);
  }

  /**
   * Rejoue le rendu depuis le cache — AUCUN appel réseau, comme
   * `applyIndicatorVisibility`. Masquer une stratégie n'a pas à relancer un
   * backtest : la requête demande tout ce qui est attaché, l'affichage ne
   * retient que ce qui est visible.
   */
  private applyStrategyVisibility(): void {
    const layers = this.visibleStrategyResults();

    if (layers.length === 0) {
      this.strategySignals.clear();
      this.strategyPositions.clear();
      return;
    }

    this.strategySignals.render(layers);
    // La bande a besoin des bougies : un segment de position sans elles ne
    // serait qu'un début et une fin, pas une durée à colorer.
    this.strategyPositions.render(
      layers,
      this.lastCandles.map((candle) => candle.t),
    );
  }

  /** Affiche/masque chaque indicateur actif depuis le cache — AUCUN appel réseau.
   *  Appelé après un fetch (pour le rendu initial) ET à chaque toggle de visibilité. */
  private applyIndicatorVisibility(): void {
    this.activeIndicators().forEach((active) => {
      if (!active.visible) {
        this.indicatorOverlay.remove(active.id);
        return;
      }

      const points = this.indicatorSeriesCache.get(active.id);
      if (!points) return;

      this.botService.getIndicatorMeta(active.request.name).subscribe((meta) => {
        if (!meta) return;
        // Re-vérifie la visibilité au retour (garde contre race condition toggle rapide)
        const stillVisible = this.activeIndicators().find((i) => i.id === active.id)?.visible;
        if (!stillVisible) return;
        this.indicatorOverlay.render(
          active.id,
          meta,
          points,
          active.color,
          active.subFieldStyles,
          active.hlines,
        );
      });
    });
  }

  /** Rend `true` si ces bougies sont à l'écran : c'est ce qui permet d'annoncer un chart sans indicateurs. */
  private async fetchViaCandles(
    coin: string,
    startTime: number,
    endTime: number,
    token: number,
    fresh: boolean,
  ): Promise<boolean> {
    const { candles, readAt } = await firstValueFrom(
      this.hlCandle.getCandlesWithTime(
        {
          coin,
          interval: this.selectedInterval(),
          startTime,
          endTime,
        },
        { fresh },
      ),
    );

    // Même garde que dans `fetchViaAnalysis` : la réponse d'un intervalle qu'on a
    // quitté ne doit ni repeindre le chart de celui qu'on regarde, ni l'effacer.
    if (token !== this.loadToken) return false;

    if (!candles.length) {
      this.failChart(NO_CANDLES);
      return false;
    }

    this.lastCandles = candles;
    this.displayRangeStart = startTime;
    this.requestedRange = { from: startTime, to: endTime };
    this.renderCandles(candles);
    this.computeStats(candles);
    this.showCandlesReadAt(readAt, fresh, Date.now());
    // Les résultats de backtest décrivent la fenêtre du dernier appel réussi,
    // pas ces bougies-ci. Les garder laissait le bilan chiffré et la bande de
    // positions affichés sous des bougies nues — mesuré : les chiffres du 1H
    // restaient sous un chart passé en 4H, alors que le toast annonçait un
    // chart sans surcouches. Vider le cache fait aussi qu'un basculement de
    // stratégie redemande un backtest au lieu de redessiner l'ancien.
    this.clearAnalysis();
    this.scheduleOverlayDraw();
    return true;
  }

  /**
   * Aucune bougie à montrer : rien de la fenêtre précédente ne reste, et la raison prend sa place.
   *
   * L'ancien chart restait affiché sous le nouvel intervalle, avec son prix et son backtest : vu le
   * 2026-12-25, les chiffres du 2H sous un sélecteur en 30m, l'erreur écrite sous le chart, hors de l'écran.
   */
  private failChart(failure: ChartFailure): void {
    this.lastCandles = [];
    // Sans bougie, la bibliothèque lève « Value is null » quand on lui demande une plage : le prochain
    // redimensionnement la redemanderait.
    this.requestedRange = null;
    this.candleSeries?.setData([]);
    this.volumeSeries?.setData([]);
    this.clearAnalysis();
    this.currentPrice.set('—');
    this.candlesAsOf.set(null);
    this.chartFailure.set(failure);
    this.scheduleOverlayDraw();
  }

  /** Retire tout ce que le bot a calculé : résultats, séries, et ce qui en est dessiné. */
  private clearAnalysis(): void {
    this.strategyResults.set(new Map());
    this.formingOpenTime.set(null);
    this.strategySignals.clear();
    this.strategyPositions.clear();
    this.expressionsPane.clear();
    this.indicatorSeriesCache.clear();
    this.expressionSeriesCache.set(new Map());
    this.activeIndicators().forEach((i) => this.indicatorOverlay.remove(i.id));
  }

  /**
   * Affiche l'heure des bougies qu'on vient de peindre, et dit ce qu'elle a de suspect.
   *
   * `readAt` à `null` : le bot n'a pas rendu `candlesAgeMs` — un bot d'avant les types partagés 0.35.0.
   * On ne devine pas une heure à sa place, et on ne laisse pas non plus l'heure du chargement précédent :
   * elle décrirait d'autres bougies.
   */
  private showCandlesReadAt(readAt: number | null, askedFresh: boolean, receivedAt: number): void {
    if (readAt === null) {
      this.candlesAsOf.set(null);
      this.candlesAgeNotice.set(
        'The bot did not say how old these candles are (older bot version?): they may be stale.',
      );
      return;
    }

    const asOf = formatCandlesReadAt(readAt, receivedAt);
    this.candlesAsOf.set(asOf);
    if (freshReadWasIgnored(askedFresh, readAt, receivedAt)) {
      this.candlesAgeNotice.set(
        `Refresh asked for new candles, but the bot sent older ones (read at ${asOf}).`,
      );
    }
  }

  loadData(): void {
    this.fetchFn.set(this.buildFetchFn());
  }

  /**
   * Le bouton de rafraîchissement : tout, sans cache — bougies et ordres. Avant le 2026-11-15 il appelait
   * `loadData()`, donc servait les caches (jusqu'à un quart d'intervalle : 6 h en 1D) et ne relisait
   * jamais les ordres.
   */
  refresh(): void {
    this.fetchFn.set(this.buildFetchFn({ force: true }));
  }

  // ── Chart setup ────────────────────────────────────────────────────────────

  private buildChart(el: HTMLDivElement): void {
    const h = el.getBoundingClientRect().height || 400;

    this.chart = createChart(el, {
      width: el.clientWidth,
      height: h,
      layout: {
        background: { type: ColorType.Solid, color: 'transparent' },
        textColor:
          getComputedStyle(document.documentElement).getPropertyValue('--ion-text-color') || '#ccc',
        fontSize: 11,
      },
      grid: {
        vertLines: { color: 'rgba(128,128,128,0.1)' },
        horzLines: { color: 'rgba(128,128,128,0.1)' },
      },
      crosshair: { mode: 1 },
      rightPriceScale: { borderVisible: false },
      timeScale: { borderVisible: false, timeVisible: true },
    });

    this.candleSeries = this.chart.addSeries(CandlestickSeries, {
      upColor: this.COLOR_BUY,
      downColor: this.COLOR_SELL,
      borderVisible: false,
      wickUpColor: this.COLOR_BUY,
      wickDownColor: this.COLOR_SELL,
    });

    this.volumeSeries = this.chart.addSeries(HistogramSeries, {
      color: 'rgba(128,128,128,0.3)',
      priceFormat: { type: 'volume' },
      priceScaleId: 'volume',
    });

    this.indicatorOverlay.attach(this.chart);
    this.strategySignals.attach(this.candleSeries);
    this.strategyPositions.attach(this.chart);
    this.expressionsPane.attach(this.chart);

    this.chart.priceScale('volume').applyOptions({
      scaleMargins: { top: 0.8, bottom: 0 },
    });

    // Redessine l'overlay à chaque scroll / zoom
    this.chart.timeScale().subscribeVisibleLogicalRangeChange(() => {
      this.scheduleOverlayDraw();
    });

    this.subscribeChartEvents();

    // Initialise le canvas overlay
    const canvas = this.overlayEl()?.nativeElement;
    if (canvas) this.initOverlay(canvas, el);
  }

  // ── Candle rendering ───────────────────────────────────────────────────────

  private renderCandles(candles: CandleSnapshot[]): void {
    // Toute l'échelle suit : les indicateurs posés sur les prix prennent le format de la première série.
    this.candleSeries?.applyOptions({ priceFormat: candlePriceFormat(candles) });
    this.candleSeries?.setData(
      candles.map((c) => ({
        time: Math.floor(c.t / 1000) as UTCTimestamp,
        open: parseFloat(c.o),
        high: parseFloat(c.h),
        low: parseFloat(c.l),
        close: parseFloat(c.c),
      })),
    );

    this.volumeSeries?.setData(
      candles.map((c) => ({
        time: Math.floor(c.t / 1000) as UTCTimestamp,
        value: parseFloat(c.v),
        color: parseFloat(c.c) >= parseFloat(c.o) ? 'rgba(45,211,111,0.4)' : 'rgba(235,68,90,0.4)',
      })),
    );

    this.applyChartRange();

    // La taille réelle n'est connue qu'après la mise en page : ce cycle sert à
    // la corriger, et **rien d'autre**. Il refaisait un `fitContent()` qui
    // effaçait la plage demandée juste avant (voir `requestedRange`).
    requestAnimationFrame(() => {
      const el = this.chartEl()?.nativeElement;
      if (el) {
        const rect = el.getBoundingClientRect();
        if (rect.height > 0) {
          this.chart?.applyOptions({ width: rect.width, height: rect.height });
          this.applyChartRange();
        }
      }

      /**
       * Les marqueurs sont **reposés** une fois les bougies engagées, et ce
       * n'est pas une précaution : posés dans le même tour que `setData`, le
       * greffon les garde en mémoire sans jamais les dessiner.
       *
       * Mesuré le 2026-10-14 après un passage 1H → 4H : `markers()` rendait bien
       * les 11 marqueurs, aux bonnes dates, sur la bonne série, à des
       * coordonnées dans la fenêtre (704, 1559, 1687 px sur 1838 de large) — et
       * le chart n'en dessinait **aucun**. Les reposer à l'identique
       * (`setMarkers(markers())`) les faisait apparaître sans rien changer
       * d'autre : c'est donc l'instant de la pose qui était en cause, pas leur
       * contenu.
       *
       * ⚠️ Trois corrections de la plage d'affichage ont précédé celle-ci sans
       * jamais toucher le vrai défaut : les contrôles portaient sur les
       * coordonnées calculées, jamais sur ce qui était peint. Une capture aurait
       * tranché en une minute.
       */
      this.applyStrategyVisibility();
    });
  }

  /**
   * Replace le chart sur la plage demandée, ou sur son contenu à défaut.
   *
   * Appelée partout où la taille ou les données changent : une plage demandée
   * doit survivre à un redimensionnement, sinon l'écran repart sur l'amorçage
   * sans que personne ne l'ait voulu.
   */
  private applyChartRange(): void {
    const range = this.requestedRange;
    if (range === null) {
      this.chart?.timeScale().fitContent();
      return;
    }

    this.chart?.timeScale().setVisibleRange({
      from: Math.floor(range.from / 1000) as Time,
      to: Math.floor(range.to / 1000) as Time,
    });
  }

  // ── Stats ──────────────────────────────────────────────────────────────────

  private computeStats(candles: CandleSnapshot[]): void {
    const first = parseFloat(candles[0].o);
    const last = parseFloat(candles[candles.length - 1].c);
    const change = ((last - first) / first) * 100;
    const changeAbs = last - first;

    const { formatter } = candlePriceFormat(candles);

    this.priceChange.set(change);
    this.priceChangeAbs.set((changeAbs >= 0 ? '+' : '') + formatter(changeAbs));
    this.currentPrice.set(formatter(last));
  }

  // ── Canvas overlay ─────────────────────────────────────────────────────────

  private subscribeChartEvents(): void {
    this.chart!.timeScale().subscribeVisibleLogicalRangeChange(() => {
      this.scheduleOverlayDraw();
    });

    this.chart!.subscribeCrosshairMove(() => {
      this.scheduleOverlayDraw();
    });

    const el = this.chartEl()!.nativeElement;
    el.addEventListener('mouseup', this.onMouseUp);
    el.addEventListener('touchend', this.onTouchEnd);
  }

  private getIntervalSeconds(): number {
    const map: Record<CandleInterval, number> = {
      '1m': 60,
      '3m': 180,
      '5m': 300,
      '15m': 900,
      '30m': 1800,
      '1h': 3600,
      '2h': 7200,
      '4h': 14400,
      '8h': 28800,
      '12h': 43200,
      '1d': 86400,
      '3d': 259200,
      '1w': 604800,
      '1M': 2592000,
    };
    return map[this.selectedInterval()] ?? 3600;
  }

  private initOverlay(canvas: HTMLCanvasElement, container: HTMLDivElement): void {
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    this.overlayCtx = ctx;

    // Synchronise les dimensions du canvas avec le container
    this.resizeObserver = new ResizeObserver(() => {
      const rect = container.getBoundingClientRect();
      canvas.width = rect.width;
      canvas.height = rect.height || 400;
      this.chart?.applyOptions({ width: rect.width, height: rect.height || 400 });
      /**
       * ⚠️ Sans ça, un changement de largeur **réduit la fenêtre** au lieu de la
       * redessiner : `lightweight-charts` garde l'espacement entre bougies et
       * montre donc moins de bougies sur un chart plus étroit.
       *
       * Mesuré le 2026-10-14 en passant de 1134 à 344 px de large : la plage
       * affichée tombait de 42 bougies (6 au 13 octobre) à 13 (11 au 13), et les
       * flèches d'entrée et de sortie visibles de 6 à 4 — sans qu'aucune donnée
       * n'ait changé. Le prochain rendu complet (un changement d'intervalle, par
       * exemple) réappliquait la plage et les faisait réapparaître : d'où des
       * flèches qui « ne sont pas les mêmes » au chargement et au retour.
       */
      this.applyChartRange();
      this.drawOverlay();
    });
    this.resizeObserver.observe(container);
  }

  /** Planifie un redraw au prochain frame (évite les draws en doublon). */
  private scheduleOverlayDraw(): void {
    cancelAnimationFrame(this.animFrame!);
    this.animFrame = requestAnimationFrame(() => this.drawOverlay());
  }

  private drawOverlay(): void {
    const ctx = this.overlayCtx;
    const snap = this.coinSnapshot();

    if (!ctx || !this.candleSeries || !this.chart) return;

    ctx.clearRect(0, 0, ctx.canvas.width, ctx.canvas.height);

    if (!snap) return;

    this.drawOrderLines(ctx, snap.historicalOrders);
    this.drawTrailingStops(ctx, snap.openOrders, snap.historicalOrders);
    this.drawFills(ctx, snap.fills);
  }

  private drawFills(ctx: CanvasRenderingContext2D, fills: HLUserFill[]): void {
    const intervalSec = this.getIntervalSeconds();

    for (const fill of fills) {
      const snappedTime = (Math.floor(fill.time / 1000 / intervalSec) *
        intervalSec) as unknown as Time;
      const x = this.chart!.timeScale().timeToCoordinate(snappedTime);
      const y = this.candleSeries!.priceToCoordinate(parseFloat(fill.px));

      if (x === null || y === null) continue;

      const isBuy = fill.side === 'B';
      const color = isBuy ? this.COLOR_BUY : this.COLOR_SELL;
      const radius = 4;

      // Point précis
      ctx.beginPath();
      ctx.arc(x, y, radius, 0, Math.PI * 2);
      ctx.fillStyle = color;
      ctx.strokeStyle = '#1a1a2e';
      ctx.lineWidth = 1.5;
      ctx.fill();
      ctx.stroke();

      // Label
      ctx.fillStyle = color;
      ctx.font = '10px monospace';
      ctx.fillText(`${isBuy ? '▲' : '▼'} ${parseFloat(fill.sz).toFixed(4)}`, x + radius + 3, y + 3);
    }
  }

  /** Supprime toutes les price lines natives (si utilisées ailleurs). */
  private clearOverlay(): void {
    this.priceLines.forEach((pl) => {
      try {
        this.candleSeries?.removePriceLine(pl);
      } catch {
        /* série déjà détruite */
      }
    });
    this.priceLines = [];
  }

  private isTerminal(status: string): boolean {
    return (
      status.includes('canceled') ||
      status === 'filled' ||
      status === 'triggered' ||
      status.includes('rejected')
    );
  }

  private drawOrderLines(ctx: CanvasRenderingContext2D, orders: HLOrderStatusData[]): void {
    const groups = new Map<string, HLOrderStatusData[]>();
    for (const entry of orders) {
      const o = entry.order;
      const key = `${o.oid}`;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key)!.push(entry);
    }

    for (const chain of groups.values()) {
      // Un trailing stop natif ne se dessine pas en trait plat depuis l'historique : son niveau a bougé
      // depuis la pose. Terminé, il se reconstitue en escalier (`drawEndedTrailing`) ; ouvert, il se lit
      // dans la liste (`drawTrailingStops`).
      if (isTrailingStop(chain[0].order)) {
        this.drawEndedTrailing(ctx, chain);
        continue;
      }
      chain.sort((a, b) => {
        if (a.statusTimestamp !== b.statusTimestamp) {
          return a.statusTimestamp - b.statusTimestamp;
        }
        // À timestamp égal (ex: ordre IOC rempli instantanément), l'état
        // terminal représente toujours l'état final réel : on le place
        // après l'état non-terminal ("open") pour ne pas le traiter
        // comme actif.
        const aTerminal = this.isTerminal(a.status.toLowerCase());
        const bTerminal = this.isTerminal(b.status.toLowerCase());
        return (aTerminal ? 1 : 0) - (bTerminal ? 1 : 0);
      });
      this.drawOrderChain(ctx, chain);
    }
  }

  private drawOrderChain(ctx: CanvasRenderingContext2D, chain: HLOrderStatusData[]): void {
    const visibleRange = this.chart!.timeScale().getVisibleRange();
    const intervalSec = this.getIntervalSeconds();

    if (!visibleRange) return;

    const visibleFromMs = (visibleRange.from as unknown as number) * 1000;
    const visibleToMs = (visibleRange.to as unknown as number) * 1000;

    const isTrigger = chain[0].order.isTrigger;

    const ts = this.chart!.timeScale();
    const { times } = this.loadedCandles();
    const xLeftEdge = ts.timeToCoordinate(visibleRange.from) ?? 0;
    const xRightEdge = ts.timeToCoordinate(visibleRange.to);
    const xOf = (time: number): number | null => {
      const slot = candleSlot(times, intervalSec * 1000, time);
      if (slot.kind === 'before') return xLeftEdge;
      if (slot.kind === 'after') return xRightEdge;
      return ts.timeToCoordinate(Math.floor(slot.t / 1000) as UTCTimestamp);
    };

    // La couleur du **côté**, quel que soit le rôle : un achat en vert, une vente en rouge, comme les badges
    // LONG / SHORT et comme le chart d'Hyperliquid — mesuré par l'utilisateur le 2026-11-22, le TP et le SL
    // d'un long y sont tous deux rouges, ceux d'un short verts. Jusque-là, le TP était toujours vert et le SL
    // toujours rouge : c'est la règle de TradingView, qui donne au TP et au SL leurs propres styles
    // (`takeProfit`, `stopLoss`), mais pas celle de l'écran auquel l'utilisateur compare celui-ci. Le
    // déclencheur se reconnaît à son pointillé, et le TP du SL à sa place par rapport au prix.
    const color = chain[0].order.side === 'B' ? this.COLOR_BUY : this.COLOR_SELL;
    const dash = isTrigger ? [5, 4] : [];

    for (let i = 0; i < chain.length; i++) {
      const entry = chain[i];
      const order = entry.order;
      const status = entry.status.toLowerCase();

      if (this.isTerminal(status)) continue;

      const price = parseFloat(isTrigger ? order.triggerPx : order.limitPx);
      if (!price) continue;

      const nextTerminal = chain.find(
        (e, idx) => idx > i && this.isTerminal(e.status.toLowerCase()),
      );

      const endTs = nextTerminal ? nextTerminal.statusTimestamp : visibleToMs;
      const isActive = !nextTerminal;

      if (!isActive && (endTs < visibleFromMs || entry.statusTimestamp > visibleToMs)) continue;

      const y = this.candleSeries!.priceToCoordinate(price);
      if (y === null) continue;

      // La bougie qui **contient** l'instant, jamais la plus proche : voir `candleSlot`. Un `null` restant
      // n'a pas de place sûre, et le trait n'est pas dessiné plutôt que posé au bord gauche.
      const xStartRaw = xOf(entry.statusTimestamp);
      if (xStartRaw === null) continue;
      const xStart = Math.max(xStartRaw, xLeftEdge);

      const xEnd = nextTerminal ? xOf(nextTerminal.statusTimestamp) : xRightEdge;
      if (xEnd === null) continue;

      // ── Segment horizontal ────────────────────────────────────────────────
      ctx.beginPath();
      ctx.setLineDash(dash);
      ctx.moveTo(xStart, y);
      ctx.lineTo(xEnd, y);
      ctx.strokeStyle = color;
      ctx.lineWidth = isActive ? 1.5 : 1;
      ctx.globalAlpha = isActive ? 1 : 0.6;
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.globalAlpha = 1;

      // ── Label bord droit si segment actif ────────────────────────────────
      if (isActive) {
        const priceLabel = isTrigger ? order.triggerPx : order.limitPx;

        const fSize = 10;
        ctx.font = `${fSize}px monospace`;
        const tw = ctx.measureText(priceLabel).width;
        const padX = 6,
          padY = 4;

        ctx.fillStyle = color;
        ctx.beginPath();
        ctx.roundRect(xEnd, y - fSize / 2 - padY, tw + padX * 2, fSize + padY * 2, 3);
        ctx.fill();

        ctx.fillStyle = '#000';
        ctx.fillText(priceLabel, xEnd + padX, y + fSize / 2 - 2);
      }
    }
  }

  /**
   * Les trailing stops natifs ouverts : leur **départ** (`trailingStart`, lu dans l'historique déjà
   * chargé), un rond creux à l'heure de la pose, puis leur **escalier** reconstitué bougie par bougie
   * jusqu'au niveau actuel (`trailing-stop-staircase.util.ts`) — sans étiquette, à la demande de
   * l'utilisateur (2026-11-20) : l'escalier finit sur le niveau, synchro aux bougies comme les lignes
   * des stops ordinaires.
   *
   * Sans escalier (pose hors des bougies chargées ou absente de l'historique, pose en attente, bougies
   * qui n'atteignent pas le présent), le niveau actuel garde son segment et son étiquette : rien d'autre
   * ne le dirait. Hors de l'échelle aussi, où l'étiquette collée au bord est le seul signe. Un état
   * illisible n'a pas de prix sûr : il est dit en haut du chart au lieu d'être tu.
   */
  private drawTrailingStops(
    ctx: CanvasRenderingContext2D,
    orders: HLFrontendOpenOrder[],
    history: HLOrderStatusData[],
  ): void {
    const visibleRange = this.chart!.timeScale().getVisibleRange();
    if (!visibleRange) return;
    const xEnd = this.chart!.timeScale().timeToCoordinate(visibleRange.to);
    if (xEnd === null) return;

    const intervalMs = this.getIntervalSeconds() * 1000;
    const now = Date.now();

    let unreadable = 0;
    for (const order of orders) {
      const view = trailingStopView(order);
      if (!view) continue;
      const mark = trailingChartMark(view, order);
      if (!mark) {
        unreadable++;
        continue;
      }
      const start = trailingStart(order.oid, history);
      if (start) this.drawTrailingStart(ctx, start, start.waiting ? 'waiting' : mark.tone, false);

      const candles = this.staircaseCandles();
      const stairs = trailingStaircaseOf(order, history, candles, intervalMs, now);
      if (stairs.kind === 'drawn') {
        this.drawTrailingStaircase(ctx, stairs.steps, mark.tone, false);
      }
      this.drawTrailingMark(ctx, mark, xEnd, stairs.kind === 'drawn');
    }

    if (unreadable > 0) {
      ctx.font = '11px monospace';
      ctx.fillStyle = this.COLOR_SELL;
      ctx.fillText(`${unreadable} trailing stop(s) unreadable: see open orders`, 8, 16);
    }
  }

  /**
   * Les bougies chargées, sous les formes que lisent l'escalier et `candleSlot` : converties une fois par
   * série reçue, pas à chaque image d'un défilement.
   */
  private candleCache: {
    from: CandleSnapshot[];
    candles: StaircaseCandle[];
    times: number[];
  } | null = null;
  private loadedCandles(): { candles: StaircaseCandle[]; times: number[] } {
    if (this.candleCache?.from !== this.lastCandles) {
      this.candleCache = {
        from: this.lastCandles,
        candles: this.lastCandles.map((c) => ({ t: c.t, h: Number(c.h), l: Number(c.l) })),
        times: this.lastCandles.map((c) => c.t),
      };
    }
    return this.candleCache;
  }
  private staircaseCandles(): StaircaseCandle[] {
    return this.loadedCandles().candles;
  }

  /**
   * Un trailing stop **terminé** — déclenché, annulé, ou remplacé par un Replace —, dessiné comme un TP ou
   * un SL terminé (demande de l'utilisateur, 2026-11-22) : trait fin, estompé, sans étiquette, avec son
   * rond de départ et son escalier reconstitué (`endedTrailingStaircase`). Une pose en attente, un état de
   * fin illisible ou une pose antérieure aux bougies chargées n'en ont pas : rien n'est dessiné, plutôt
   * qu'un trait plat qui raconterait un stop resté au même niveau.
   */
  private drawEndedTrailing(ctx: CanvasRenderingContext2D, chain: HLOrderStatusData[]): void {
    const intervalMs = this.getIntervalSeconds() * 1000;
    const stairs = endedTrailingStaircase(chain, this.staircaseCandles(), intervalMs);
    if (stairs.kind !== 'drawn') return;
    const tone = chain[0].order.side === 'B' ? 'buy' : 'sell';
    const start = trailingStart(chain[0].order.oid, chain);
    if (start) this.drawTrailingStart(ctx, start, tone, true);
    this.drawTrailingStaircase(ctx, stairs.steps, tone, true);
  }

  /**
   * Le départ d'un trailing stop : un rond **creux**, pour ne pas se lire comme un remplissage (rond
   * plein). Sans texte depuis le 2026-11-20 : « TS start » (sans prix depuis le 2026-11-19) a été retiré
   * par l'utilisateur, l'escalier qui en part suffisant à dire ce qu'il est. Hors des bougies chargées, il
   * n'a pas d'abscisse : rien n'est dessiné.
   */
  private drawTrailingStart(
    ctx: CanvasRenderingContext2D,
    start: TrailingStart,
    tone: TrailingChartMark['tone'],
    ended: boolean,
  ): void {
    const intervalSec = this.getIntervalSeconds();
    const time = (Math.floor(start.time / 1000 / intervalSec) * intervalSec) as unknown as Time;
    const x = this.chart!.timeScale().timeToCoordinate(time);
    const y = this.candleSeries!.priceToCoordinate(parseFloat(start.price));
    if (x === null || y === null) return;

    ctx.save();
    ctx.beginPath();
    ctx.arc(x, y, 4, 0, Math.PI * 2);
    ctx.strokeStyle =
      tone === 'waiting' ? this.COLOR_WAITING : tone === 'buy' ? this.COLOR_BUY : this.COLOR_SELL;
    ctx.lineWidth = ended ? 1 : 1.5;
    ctx.globalAlpha = ended ? 0.6 : 1;
    ctx.stroke();
    ctx.restore();
  }

  /**
   * L'escalier d'un trailing stop : une marche par bougie, sur toute sa largeur.
   *
   * - une bougie où le stop n'a pas bougé de façon sûre : un trait **pointillé**, comme le niveau d'un
   *   stop ordinaire (`drawOrderChain`) ;
   * - une bougie où il a bougé : une **bande** translucide entre le stop à son ouverture et le stop à sa
   *   clôture. L'heure exacte du mouvement dans la bougie n'est pas connue, et une marche nette
   *   l'affirmerait (voir `trailing-stop-staircase.util.ts`).
   *
   * Terminé, il est estompé et plus fin, comme le segment d'un ordre terminé (`drawOrderChain`).
   */
  private drawTrailingStaircase(
    ctx: CanvasRenderingContext2D,
    steps: StaircaseStep[],
    tone: TrailingChartMark['tone'],
    ended: boolean,
  ): void {
    const ts = this.chart!.timeScale();
    const series = this.candleSeries!;
    // La largeur d'une bougie à l'écran, qui suit le zoom.
    const x0 = ts.logicalToCoordinate(0 as Logical);
    const x1 = ts.logicalToCoordinate(1 as Logical);
    if (x0 === null || x1 === null) return;
    const half = Math.abs(x1 - x0) / 2;

    const color = tone === 'buy' ? this.COLOR_BUY : this.COLOR_SELL;
    const bands: { x: number; y: number; w: number; h: number }[] = [];
    ctx.save();
    // Coupé au pane : le canvas de surcouche couvre aussi l'axe des dates, et un niveau hors de l'échelle
    // y peignait l'escalier, sous les dates (capture du 2026-11-20, bougies 1D). Hors de l'échelle, c'est
    // l'étiquette collée au bord qui le dit (`drawTrailingMark`).
    const pane = this.chart!.paneSize(0);
    ctx.beginPath();
    ctx.rect(0, 0, pane.width, pane.height);
    ctx.clip();
    ctx.beginPath();
    let last: { x: number; y: number } | null = null;
    for (const step of steps) {
      const x = ts.timeToCoordinate(Math.floor(step.t / 1000) as UTCTimestamp);
      const yFrom = series.priceToCoordinate(step.from);
      const yTo = series.priceToCoordinate(step.to);
      if (x === null || yFrom === null || yTo === null) {
        last = null;
        continue;
      }
      if (Math.abs(yFrom - yTo) < 1) {
        // Une marche plate qui prolonge la précédente reste dans le même tracé : le pointillé ne
        // recommence pas à chaque bougie.
        if (last === null || Math.abs(last.x - (x - half)) > 0.5 || Math.abs(last.y - yTo) > 0.5) {
          ctx.moveTo(x - half, yTo);
        }
        ctx.lineTo(x + half, yTo);
        last = { x: x + half, y: yTo };
      } else {
        bands.push({
          x: x - half,
          y: Math.min(yFrom, yTo),
          w: 2 * half,
          h: Math.abs(yFrom - yTo),
        });
        last = null;
      }
    }
    const alpha = ended ? 0.6 : 1;
    ctx.setLineDash([5, 4]);
    ctx.strokeStyle = color;
    ctx.lineWidth = ended ? 1 : 1.5;
    ctx.globalAlpha = alpha;
    ctx.stroke();
    ctx.setLineDash([]);
    // Le remplissage translucide dit « incertain » ; le contour plein porte le contraste. Seul, le
    // remplissage à 35 % tombait à 1,60:1 sur le fond clair (#feffff) et 1,55:1 sur le sombre (#1d1d1d),
    // sous le seuil de 3:1 d'un graphique (WCAG 1.4.11) ; le rouge plein tient 3,81:1 et 4,4:1
    // (calculés le 2026-11-20, docs/theming.md).
    ctx.fillStyle = color;
    ctx.lineWidth = 1;
    for (const b of bands) {
      ctx.globalAlpha = 0.35 * alpha;
      ctx.fillRect(b.x, b.y, b.w, b.h);
      ctx.globalAlpha = alpha;
      ctx.strokeRect(b.x + 0.5, b.y + 0.5, Math.max(b.w - 1, 0), Math.max(b.h - 1, 0));
    }
    ctx.restore();
  }

  /**
   * Le niveau actuel d'un trailing stop, au bord droit : son étiquette, le prix seul comme celle d'un TP
   * ou d'un SL (rétablie le 2026-11-22, après deux jours sans). Avec un escalier dessiné, pas de segment :
   * l'escalier finit sur ce niveau. Sans escalier, un court segment le porte. Hors de l'échelle,
   * l'étiquette se colle au bord franchi, avec une flèche.
   */
  private drawTrailingMark(
    ctx: CanvasRenderingContext2D,
    mark: TrailingChartMark,
    xEnd: number,
    staircase: boolean,
  ): void {
    const rawY = this.candleSeries!.priceToCoordinate(parseFloat(mark.price));
    if (rawY === null) return;

    const fSize = 10;
    const padX = 6;
    const padY = 4;
    // Hors de l'échelle, collé au bord franchi avec une flèche, sans segment : voir `pinToPane`.
    const { y, pinned } = pinToPane(rawY, this.chart!.paneSize(0).height, fSize / 2 + padY);
    const label = pinned === null ? mark.label : `${mark.label} ${pinned === 'above' ? '↑' : '↓'}`;

    const color =
      mark.tone === 'waiting'
        ? this.COLOR_WAITING
        : mark.tone === 'buy'
          ? this.COLOR_BUY
          : this.COLOR_SELL;
    const segment = 48;

    if (pinned === null && !staircase) {
      ctx.beginPath();
      ctx.setLineDash(mark.tone === 'waiting' ? [2, 3] : [5, 4]);
      ctx.moveTo(xEnd - segment, y);
      ctx.lineTo(xEnd, y);
      ctx.strokeStyle = color;
      ctx.lineWidth = 1.5;
      ctx.stroke();
      ctx.setLineDash([]);
    }

    ctx.font = `${fSize}px monospace`;
    const tw = ctx.measureText(label).width;
    const boxWidth = tw + padX * 2;
    // Rentrée dans le canvas : posée à `xEnd`, l'étiquette débordait à droite et perdait sa flèche
    // (mesuré le 2026-11-17, « TS ≤ 1250 » sans son « ↓ », du temps du préfixe).
    const xBox = Math.min(xEnd, ctx.canvas.width - boxWidth);
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.roundRect(xBox, y - fSize / 2 - padY, boxWidth, fSize + padY * 2, 3);
    ctx.fill();
    ctx.fillStyle = '#000';
    ctx.fillText(label, xBox + padX, y + fSize / 2 - 2);
  }

  // ── UI handlers ────────────────────────────────────────────────────────────

  onPresetChange(preset: DatePreset): void {
    this.selectedPreset.set(preset);
    this.selectedInterval.set(preset.interval);
    this.persistInterval();
    this.hlCache.updateConfig({ fillsLookbackDays: preset.days });
    this.loadData();
  }

  onIntervalChange(interval: CandleInterval): void {
    this.selectedInterval.set(interval);
    this.persistInterval();
    this.hlCache.updateConfig({ fillsLookbackDays: this.selectedPreset().days });
    this.loadData();
  }

  get changeSign(): string {
    return this.priceChange() >= 0 ? '+' : '';
  }

  /**
   * La liste des ordres compare au nom de l'exchange : filtrée sur `HYPE/USDC`, elle serait vide. Si ce nom
   * ne peut pas être lu, elle s'ouvre sans filtre, plutôt que vide sous un nom qu'elle ne connaît pas.
   */
  async navigateToOpenOrders(): Promise<void> {
    const coin = this.coin();
    let name: string | null = null;
    try {
      if (coin !== null) name = await firstValueFrom(this.hlMarket.findProtocolName(coin));
    } catch (error) {
      console.error(
        `[WatchlistDetail] protocol name of ${coin} not read, orders unfiltered`,
        error,
      );
    }
    await this.router.navigate(['/secure/open-orders'], {
      queryParams: name === null ? {} : { coin: name },
    });
  }

  // ── Indicators ────────────────────────────────────────────────────────────

  async openIndicatorPicker(existing?: ActiveIndicator): Promise<void> {
    const modal = await this.modalCtrl.create({
      component: IndicatorPickerComponent,
      componentProps: {
        editingIndicator: () => existing,
      },
      breakpoints: [0, 1],
      initialBreakpoint: 1,
    });
    await modal.present();
    const { data, role } = await modal.onWillDismiss();
    if (role === 'confirm' && data) {
      const updated = data as ActiveIndicator;
      this.activeIndicators.update((list) => {
        const idx = list.findIndex((i) => i.id === updated.id);
        if (idx === -1) return [...list, updated];
        const next = [...list];
        next[idx] = updated;
        return next;
      });
      this.persistLayout();
      this.loadData();
    }
  }

  editIndicator(indicator: ActiveIndicator): void {
    this.openIndicatorPicker(indicator);
  }

  toggleIndicatorVisibility(id: string): void {
    this.activeIndicators.update((list) =>
      list.map((i) => (i.id === id ? { ...i, visible: !i.visible } : i)),
    );
    this.applyIndicatorVisibility();
    this.persistLayout();
  }

  removeIndicator(id: string): void {
    this.indicatorOverlay.remove(id);
    this.indicatorSeriesCache.delete(id);
    this.activeIndicators.update((list) => list.filter((i) => i.id !== id));
    this.persistLayout();
  }

  indicatorLabel(active: ActiveIndicator): string {
    return formatIndicatorLabel(active.request);
  }

  dotColor(active: ActiveIndicator): string {
    const styles = active.subFieldStyles;
    if (!styles) return active.color || '#888';

    const name = active.request.name;
    const canonicalOrder = this.botService.getIndicatorSubFieldNames(name);

    // Le point du chip ne peut représenter qu'une seule couleur : on prend la
    // première ligne VISIBLE dans l'ordre canonique renvoyé par le bot
    // (IndicatorMetadata.subFields), pas l'ordre — non garanti — des clés de l'objet.
    const preferred =
      canonicalOrder.find((field) => styles[field]?.visible !== false) ??
      canonicalOrder.find((field) => styles[field]) ??
      Object.keys(styles)[0];

    return (preferred ? styles[preferred]?.color : undefined) ?? '#888';
  }

  /**
   * Enregistre la configuration du chart — indicateurs, stratégies attachées,
   * expressions, visibilités.
   *
   * Appelée depuis une dizaine de gestes, sans être attendue : c'est voulu, un
   * basculement de visibilité ne doit pas attendre le stockage. Mais une
   * promesse rejetée qu'on ne regarde pas est une écriture perdue en silence —
   * et on rouvrirait l'app devant un chart qu'on croyait configuré. L'échec est
   * donc annoncé, une seule fois (voir `announceLayoutNotSaved`).
   */
  private persistLayout(): void {
    this.save(() => ({
      activeIndicators: this.activeIndicators(),
      strategyRefs: this.strategyRefs(),
      expressionRefs: this.expressionRefs(),
    }));
  }

  /**
   * Enregistre l'intervalle choisi ici (décidé le 2026-12-15) : rouvrir le chart le retrouve. Jamais
   * celui qu'impose une paire du bot ouverte par `?botPair=`, qui n'est pas un choix fait sur ce
   * chart. La période affichée, elle, ne s'enregistre pas (`docs/watchlist/account-sync.md`).
   */
  private persistInterval(): void {
    this.save(() => ({ interval: this.selectedInterval() }));
  }

  /**
   * Une paire hors de la watchlist n'enregistre rien, sans rien en dire : c'est l'usage. Un chart
   * dont la configuration ne s'enregistre pas (`layoutNotSaved`) le dit déjà sous la bande, une fois
   * pour toutes, au lieu d'un toast à chaque geste.
   *
   * Un geste fait pendant que le choix d'un conflit s'écrit attend que ce soit fait, et enregistre
   * ce que le chart montre **alors** : ses listes d'avant remettraient les valeurs qu'on vient
   * d'écarter. D'où une fonction, et non les valeurs.
   */
  private save(changes: () => WatchlistItemChanges): void {
    const settling = this.settling();
    if (settling !== null) {
      void settling.then(() => this.save(changes));
      return;
    }

    const coin = this.coin();
    if (!coin || !this.watchlistService.getByCoin(coin) || this.layoutNotSaved()) return;

    void this.watchlistService
      .update(coin, changes())
      .then(() => {
        this.announcedSaveFailure = false;
      })
      .catch(() => this.announceLayoutNotSaved());
  }

  /**
   * Dit que la configuration n'est plus enregistrée, **une fois**.
   *
   * Même raison que pour le repli en bougies nues : c'est un état, pas un
   * événement. Il reste vrai tant que la cause dure, et chaque bascule de
   * visibilité rappellerait la méthode — trois toasts de 6 s présentés à la
   * suite se lisent comme un seul qui ne part jamais.
   */
  private async announceLayoutNotSaved(): Promise<void> {
    if (this.announcedSaveFailure) return;
    this.announcedSaveFailure = true;
    await this.showSaveToast(
      'Chart layout not saved — it will be lost when you reopen this chart.',
    );
  }

  private async showSaveToast(message: string): Promise<void> {
    await this.dismissSaveToast();

    this.saveToast = await this.toastCtrl.create({ message, color: 'danger', duration: 6000 });
    await this.saveToast.present();
  }

  // ── Conflit avec le compte ─────────────────────────────────────────────────

  /** L'utilisateur dit quel côté garder, pour tous les conflits de ce chart. */
  keepSide(side: ChartSide): void {
    const coin = this.coin();
    if (coin === null || this.settling() !== null) return;
    this.settling.set(this.settleConflict(coin, side).finally(() => this.settling.set(null)));
  }

  /**
   * Range le choix, puis montre ce qu'il a changé. Garder cet appareil ne change rien au chart : il
   * montre déjà ses valeurs, et seul le bandeau s'en va. Garder le compte change la configuration
   * rangée : le chart la reprend et se redessine. Ce qui reste à envoyer part à la sortie du chart.
   */
  private async settleConflict(coin: string, side: ChartSide): Promise<void> {
    try {
      await this.watchlistService.resolveConflict(coin, side);
    } catch (error) {
      console.error('[WatchlistDetail] conflict choice not saved', error);
      const reason = error instanceof Error ? error.message : 'unknown error';
      void this.showSaveToast(`Your choice was not saved (${reason}). It still has to be made.`);
      return;
    }

    const stored = this.watchlistService.getByCoin(coin);
    if (side !== 'account' || !stored) return;
    // Une paire du bot ouverte garde son intervalle, comme à l'ouverture de la page.
    const imposed = this.botPair() === null ? null : this.selectedInterval();
    this.takeStored(stored);
    if (imposed !== null) this.selectedInterval.set(imposed);
    this.loadData();
  }

  /** Referme l'annonce en cours — voir `dismissFailureToast` pour le pourquoi. */
  private async dismissSaveToast(): Promise<void> {
    const toast = this.saveToast;
    this.saveToast = null;
    await toast?.dismiss();
  }

  /**
   * Documents désignés par TOUTES les références attachées, visibles ou non.
   *
   * L'analyse demande tout ce qui est attaché — même patron que les
   * indicateurs, où la requête porte la liste active et l'affichage filtre
   * ensuite. Basculer la visibilité redevient ainsi instantané.
   */
  private attachedStrategies() {
    return this.strategyRefs()
      .map((ref) => this.strategyLibrary.getById(ref.strategyId))
      .filter((document) => document !== undefined);
  }

  strategyName(strategyId: string): string {
    return this.strategyLibrary.getById(strategyId)?.name ?? 'Unavailable';
  }

  /**
   * Ce qui part au backtest et ce qui reste à quai, d'un seul appel.
   *
   * La marque affichée et la liste envoyée sortent de la même partition : deux
   * prédicats à deux endroits auraient fini par ne plus dire la même chose, et
   * c'est cet écart-là qui produit un affichage faux.
   */
  private readonly attachedPartition = computed(() =>
    partitionAttachedStrategies(this.attachedStrategies()),
  );

  /** `true` si cette stratégie est attachée au chart mais jamais évaluée. */
  isUnevaluated(strategyId: string): boolean {
    return this.attachedPartition().skipped.some((document) => document.id === strategyId);
  }

  /**
   * Noms des stratégies attachées qu'aucun backtest n'évalue.
   *
   * Affichés sous la bande, parce que l'icône seule ne porte pas le motif : un
   * `title` est un survol, donc rien sur un téléphone.
   */
  readonly unevaluatedNames = computed(() =>
    this.attachedPartition()
      .skipped.map((document) => document.name)
      .join(', '),
  );

  strategyColorOf(strategyId: string): string {
    return strategyColor(strategyId);
  }

  // ── Backtest report ────────────────────────────────────────────────────────

  /**
   * Le palier vient de chaque rapport, et la note parle pour **tous** ceux qui
   * sont à l'écran : deux stratégies pourraient porter deux paliers, et une
   * note qui n'en nommerait qu'un serait fausse pour l'autre.
   */
  readonly backtestLimits = computed(() =>
    backtestLimits(this.visibleStrategyResults().map((result) => result.report.fees)),
  );
  readonly formatPercent = formatPercent;
  readonly percentTone = percentTone;
  /** Les stratégies mesurées sur moins que la période demandée, à dire avant leurs chiffres. */
  readonly lateStarts = computed(() => lateStartLines(this.visibleStrategyResults(), this.locale));
  readonly statsOf = statsOf;
  readonly drawdownWindow = drawdownWindow;
  readonly holdGap = holdGap;
  readonly measuredSpan = (result: StrategyRunResult) =>
    measuredSpan(result.report, result.request.interval, this.locale);
  readonly formatDuration = formatDuration;

  sideLabel(side: PositionSide): string {
    return side === 'LONG' ? 'Long' : 'Short';
  }

  async openBacktestReport(result: StrategyRunResult): Promise<void> {
    const modal = await this.modalCtrl.create({
      component: BacktestReportModalComponent,
      componentProps: {
        name: () => result.name,
        color: () => result.color,
        report: () => result.report,
        strategyId: () => result.strategyId,
        strategy: () => result.strategy,
        request: () => result.request,
        sides: () => result.sides,
        orders: () => result.orders,
        formingOpenTime: () => this.formingOpenTime(),
      },
    });
    await modal.present();

    const { data, role } = await modal.onWillDismiss<BacktestFocus>();
    if (role === 'focus' && data) this.focusChartOn(data, result.report);
  }

  /**
   * Recentre le chart principal sur un trade touché dans le rapport : c'est là
   * que ses bougies, ses marqueurs et sa bande de position se lisent ensemble.
   *
   * La plage peut remonter dans l'amorçage (position héritée) : ces bougies sont
   * bien dessinées, seulement hors de la fenêtre affichée par défaut.
   */
  private focusChartOn(focus: BacktestFocus, report: BacktestReport): void {
    const lastCandleTime = report.to ?? this.lastCandles.at(-1)?.t;
    if (!this.chart || lastCandleTime === undefined) return;

    const intervalMs = CANDLE_INTERVAL_MINUTES[this.selectedInterval()] * 60_000;
    const { from, to } = tradeFocusRange(focus, intervalMs, lastCandleTime);
    // Le zoom devient la plage demandée : sans ça, le prochain redimensionnement
    // le remplacerait par la fenêtre du backtest, et le trade qu'on venait de
    // toucher disparaîtrait de l'écran.
    this.requestedRange = { from, to };
    this.applyChartRange();
  }

  async openStrategyPicker(): Promise<void> {
    const modal = await this.modalCtrl.create({
      component: StrategyPickerModalComponent,
      componentProps: { attachedIds: () => this.strategyRefs().map((ref) => ref.strategyId) },
      breakpoints: [0, 1],
      initialBreakpoint: 1,
    });
    await modal.present();

    const { data, role } = await modal.onWillDismiss<string[]>();
    if (role !== 'confirm' || !data) return;

    // Les références déjà présentes gardent leur visibilité ; les nouvelles
    // arrivent visibles, sans quoi les attacher n'aurait aucun effet visible.
    const previous = new Map(this.strategyRefs().map((ref) => [ref.strategyId, ref]));
    this.strategyRefs.set(
      data.map((strategyId) => previous.get(strategyId) ?? { strategyId, visible: true }),
    );

    this.persistLayout();
    this.loadData();
  }

  toggleStrategyVisibility(strategyId: string): void {
    this.strategyRefs.update((refs) =>
      refs.map((ref) => (ref.strategyId === strategyId ? { ...ref, visible: !ref.visible } : ref)),
    );
    this.persistLayout();

    // Une stratégie rendue visible alors qu'elle n'a pas de résultat en cache
    // n'a jamais été backtestée sur cette fenêtre : là seulement, il faut
    // refaire l'appel.
    const missing = this.strategyRefs().some(
      (ref) => ref.visible && !this.strategyResults().has(ref.strategyId),
    );

    if (missing) this.loadData();
    else this.applyStrategyVisibility();
  }

  /** Même règle que `toggleStrategyVisibility` : un appel seulement s'il manque un résultat. */
  toggleBotPairVisibility(): void {
    this.botPairVisible.update((visible) => !visible);
    const pair = this.botPair();
    const missing =
      pair !== null &&
      this.botPairVisible() &&
      pair.interval === this.selectedInterval() &&
      !this.strategyResults().has(pair.id);

    if (missing) this.loadData();
    else this.applyStrategyVisibility();
  }

  detachBotPair(): void {
    this.botPair.set(null);
    this.applyStrategyVisibility();
  }

  detachStrategy(strategyId: string): void {
    this.strategyRefs.update((refs) => refs.filter((ref) => ref.strategyId !== strategyId));
    this.persistLayout();
    this.applyStrategyVisibility();
  }

  // ── Expressions ────────────────────────────────────────────────────────────

  /** Chips affichées : les expressions attachées, dans l'ordre où elles sont proposées. */
  readonly selectedExpressionRows = computed(() =>
    this.availableExpressions().filter((row) =>
      this.expressionRefs().some((ref) => ref.id === row.id),
    ),
  );

  isExpressionVisible(id: string): boolean {
    return this.expressionRefs().find((ref) => ref.id === id)?.visible ?? false;
  }

  /** Masquer ou réafficher une expression déjà demandée — aucun appel réseau. */
  toggleExpressionVisibility(id: string): void {
    this.expressionRefs.update((refs) =>
      refs.map((ref) => (ref.id === id ? { ...ref, visible: !ref.visible } : ref)),
    );
    this.persistLayout();
    this.applyExpressionVisibility();
  }

  /**
   * Trous survenus après le démarrage de la série — l'amorçage d'une fenêtre
   * glissante n'en fait pas partie (expression-series.util.ts).
   *
   * Affiché parce qu'un trou n'est pas un détail de tracé : une condition qui
   * ne se déclenche jamais peut n'avoir que ce symptôme-là — un z-score sur une
   * fenêtre d'écart-type nul ne vaut rien, donc ne dépasse aucun seuil.
   */
  indeterminateCount(id: string): number {
    return this.expressionSeriesCache().get(id)?.indeterminate ?? 0;
  }

  async openExpressionPicker(): Promise<void> {
    const modal = await this.modalCtrl.create({
      component: ExpressionPickerModalComponent,
      componentProps: {
        rows: () => this.availableExpressions(),
        selectedIds: () => this.expressionRefs().map((ref) => ref.id),
      },
      breakpoints: [0, 1],
      initialBreakpoint: 1,
    });
    await modal.present();

    const { data, role } = await modal.onWillDismiss<string[]>();
    if (role !== 'confirm' || !data) return;

    // Les expressions déjà attachées gardent leur visibilité ; les nouvelles
    // arrivent visibles, sans quoi les cocher n'aurait aucun effet visible.
    const previous = new Map(this.expressionRefs().map((ref) => [ref.id, ref]));
    const added = data.some((id) => !previous.has(id));

    this.expressionRefs.set(data.map((id) => previous.get(id) ?? { id, visible: true }));
    this.persistLayout();

    // Une expression nouvellement cochée n'a pas de série : elle n'a jamais été
    // demandée au bot sur cette fenêtre. Retirer, en revanche, se règle sur
    // place — même raisonnement que pour la visibilité d'une stratégie.
    if (added) this.loadData();
    else this.applyExpressionVisibility();
  }

  removeExpression(id: string): void {
    this.expressionRefs.update((refs) => refs.filter((ref) => ref.id !== id));
    this.persistLayout();
    this.applyExpressionVisibility();
  }

  /** Range les séries d'expressions telles quelles, sans les rendre. */
  private cacheExpressionSeries(res: AnalysisResponse): void {
    const cache = new Map<string, ExpressionSeries>();

    for (const [id, points] of Object.entries(res.expressions ?? {})) {
      cache.set(id, toExpressionSeries(points as unknown as RawExpressionPoint[]));
    }

    this.expressionSeriesCache.set(cache);
  }

  /**
   * Dessine les expressions visibles depuis le cache — AUCUN appel réseau.
   *
   * Le groupe décide de l'endroit : les niveaux de prix rejoignent les bougies,
   * le reste obtient un panneau par échelle (`operand-scale.util.ts`).
   */
  private applyExpressionVisibility(): void {
    const collected = new Map(this.collectedExpressions().map((e) => [e.id, e]));
    const rows = new Map(this.availableExpressions().map((row) => [row.id, row]));
    const cache = this.expressionSeriesCache();

    const layers = this.expressionRefs()
      .filter((ref) => ref.visible)
      .map((ref): ExpressionLayer | undefined => {
        const expression = collected.get(ref.id);
        const row = rows.get(ref.id);
        const series = cache.get(ref.id);
        if (!expression || !row || !series) return undefined;

        return {
          id: ref.id,
          label: row.label,
          color: row.color,
          group: isPriceScale(expression.scale) ? PRICE_GROUP : scaleGroupOf(expression.scale),
          series,
        };
      })
      .filter((layer) => layer !== undefined);

    this.expressionsPane.render(layers);
  }
}
