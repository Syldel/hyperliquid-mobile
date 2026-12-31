import { DatePipe } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
  LOCALE_ID,
  OnInit,
  signal,
} from '@angular/core';
import {
  IonButton,
  IonButtons,
  IonContent,
  IonHeader,
  IonIcon,
  IonItem,
  IonLabel,
  IonList,
  IonNote,
  IonText,
  IonTitle,
  IonToolbar,
  ModalController,
} from '@ionic/angular/standalone';
import type {
  AnalysisRequest,
  BacktestReport,
  BacktestStats,
  ExplainedPosition,
  IExchangeStrategy,
  PositionSide,
} from '@syldel/trading-shared-types';
import { backtestSideBadge } from '@utils/order-labels.util';
import { addIcons } from 'ionicons';
import { locateOutline } from 'ionicons/icons';
import { NoticeComponent } from '@shared/components/notice/notice.component';
import { SideBadgeComponent } from '@shared/components/side-badge/side-badge.component';
import { POSITION_COLORS } from '../../services/strategy-positions-pane.service';
import {
  backtestLimits,
  drawdownWindow,
  type DrawdownWindow,
  ENTRY_GROUP_MIN_TRADES,
  entryBranchNames,
  entryGroupTables,
  equityLines,
  formatDuration,
  formatPercent,
  formatPriceForDisplay,
  lateStartNote,
  measuredPeriod,
  NO_ORDERS,
  percentTone,
  positionHow,
  type BlockOrderKinds,
  simulationNotes,
  statsOf,
  underwaterWindow,
} from '../../utils/backtest-display.util';
import { EquityCurveComponent, type EquityCurveLine } from '../equity-curve/equity-curve.component';
import { TradeExplanationModalComponent } from '../trade-explanation-modal/trade-explanation-modal.component';

/** Ce que la modale renvoie quand un trade est touché : la page recentre son chart dessus. */
export interface BacktestFocus {
  entryTime: number;
  exitTime: number | null;
}

interface StatsColumn {
  label: string;
  stats: BacktestStats;
}

/**
 * Une ligne du bloc « Deepest drawdown » : la profondeur que le tableau donne
 * déjà, et surtout ses bornes, que le tableau ne peut pas porter — trois dates
 * dans une cellule de 13 px sur un téléphone ne se lisent pas. `window` à `null`
 * est une information : la courbe n'est jamais passée sous son sommet.
 */
interface DrawdownRow {
  label: string;
  depthPercent: number;
  window: DrawdownWindow | null;
}

/**
 * Une ligne de « Still under water » : depuis quel sommet, et depuis combien de
 * temps. La profondeur n'y est pas — le tableau la donne déjà, colonne par
 * colonne, et deux chiffres identiques à deux endroits invitent à chercher une
 * différence qui n'existe pas.
 */
interface UnderwaterRow {
  label: string;
  window: DrawdownWindow;
}

const SIDE_LABELS: Record<PositionSide, string> = { LONG: 'Long', SHORT: 'Short' };

/**
 * Le gris de la référence, posé en clair plutôt que lu d'une variable CSS : la
 * courbe vit dans un canvas que `lightweight-charts` peint lui-même, hors de la
 * cascade.
 *
 * Choisi pour tenir sur les deux fonds de la modale — calculé le 2026-10-14 :
 * **4,88:1** sur le sombre (#1d1d1d) et **3,45:1** sur le clair (#feffff), au
 * -dessus des 3:1 que la WCAG demande à un objet graphique. Les gris plus clairs
 * passent mieux en sombre et moins bien en clair (`#909090` : 5,28 et 3,19) :
 * c'est le thème clair qui contraint ici.
 */
const HOLD_COLOR = '#8a8a8a';

/** Le même nom dans la légende, le tableau et les deux blocs de drawdown. */
const HOLD_LABEL = 'Buy and hold';

/**
 * Le rapport de backtest d'une stratégie, en détail : chiffres par côté,
 * courbe, positions et liste des trades.
 *
 * N'affiche que ce que le bot a calculé (`BacktestReport`). Toucher un trade
 * ouvre son explication par-dessus (`TradeExplanationModalComponent`, étape
 * 3b-2) ; son bouton cible referme la modale avec le rôle `focus` : la page
 * recentre le chart principal sur ce trade, là où ses bougies, ses marqueurs et
 * sa bande de position se lisent ensemble.
 */
@Component({
  selector: 'app-backtest-report-modal',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    DatePipe,
    IonHeader,
    IonToolbar,
    IonTitle,
    IonButtons,
    IonButton,
    IonContent,
    IonList,
    IonItem,
    IonLabel,
    IonNote,
    IonIcon,
    IonText,
    EquityCurveComponent,
    SideBadgeComponent,
    NoticeComponent,
  ],
  templateUrl: './backtest-report-modal.component.html',
  styleUrls: ['./backtest-report-modal.component.scss'],
})
export class BacktestReportModalComponent implements OnInit {
  readonly name = input.required<string>();
  readonly color = input.required<string>();
  readonly report = input.required<BacktestReport>();
  /** L'id sous lequel la stratégie est partie dans la requête : le bot la retrouve par lui. */
  readonly strategyId = input.required<string>();
  /** Le bloc **envoyé**, sur lequel l'explication d'un trade pose ses traces. */
  readonly strategy = input.required<IExchangeStrategy>();
  /** La requête qui a produit ce rapport, sans `fresh` : l'explication la rejoue telle quelle. */
  readonly request = input.required<Omit<AnalysisRequest, 'fresh'>>();
  /** Côtés sur lesquels la stratégie peut tenir une position — voir `blockSides`. */
  readonly sides = input.required<readonly PositionSide[]>();
  /**
   * Les ordres que la stratégie pose, par sorte (`blockOrderKinds`). Chaque sorte posée a sa ligne
   * dans le tableau, **même à zéro** : un stop qui ne s'est jamais déclenché est une information, et
   * l'absence de la ligne se lirait comme un stop que la simulation ne connaît pas. Une sorte que le
   * bloc ne pose pas n'a pas de ligne, qui ne dirait que zéro.
   */
  readonly orders = input<BlockOrderKinds>(NO_ORDERS);
  readonly placesOrders = computed(() => Object.values(this.orders()).some(Boolean));
  /** Ouverture de la bougie encore en cours au moment du calcul, s'il y en avait une. */
  readonly formingOpenTime = input<number | null>(null);

  private readonly modalCtrl = inject(ModalController);
  private readonly locale = inject(LOCALE_ID);

  readonly period = computed(() => measuredPeriod(this.report(), this.locale));
  readonly lateStart = computed(() => lateStartNote(this.report(), this.locale));
  readonly limits = computed(() => backtestLimits([this.report().fees]));
  readonly notes = computed(() => simulationNotes(this.report()));
  /** Les noms des branches de la stratégie envoyée avec ce rapport (types partagés 0.53.0). */
  readonly branchNames = computed(() => entryBranchNames(this.strategy()));
  readonly entryTables = computed(() =>
    entryGroupTables(this.report().byEntryCause, this.branchNames()),
  );
  readonly hasThinGroup = computed(() =>
    this.entryTables().some((table) => table.rows.some((row) => row.thin)),
  );
  readonly entryGroupMinTrades = ENTRY_GROUP_MIN_TRADES;
  readonly positionHow = positionHow;
  readonly formatPercent = formatPercent;
  readonly formatDuration = formatDuration;
  readonly formatPriceForDisplay = formatPriceForDisplay;
  readonly percentTone = percentTone;
  /** L'en-tête d'un tableau, en casse ordinaire comme ses colonnes ; une position porte la pastille. */
  readonly sideLabel = (side: PositionSide) => SIDE_LABELS[side];
  readonly sideBadge = backtestSideBadge;

  // Calculés une fois : une entrée de modale ne change pas de sa vie, et un
  // `computed` qui n'en dépendrait que d'elle ne se recalculerait jamais —
  // voir docs/conventions.md, « Une entrée de modale se lit, elle ne se suit pas ».
  readonly columns = signal<StatsColumn[]>([]);
  readonly curve = signal<EquityCurveLine[]>([]);
  readonly tradesNewestFirst = signal<BacktestReport['trades']>([]);
  readonly lastPointProvisional = signal(false);
  readonly drawdownRows = signal<DrawdownRow[]>([]);
  readonly underwaterRows = signal<UnderwaterRow[]>([]);

  constructor() {
    addIcons({ locateOutline });
  }

  ngOnInit(): void {
    const report = this.report();
    const sides = this.sides().length > 0 ? this.sides() : (['LONG', 'SHORT'] as const);

    // Le total est toujours là depuis les types partagés 0.38.0 : la simulation tient une position
    // à la fois, comme le bot, et un long et un short ne se chevauchent plus.
    const columns: StatsColumn[] = [
      ...sides.map((side) => ({ label: SIDE_LABELS[side], stats: statsOf(report, side) })),
      { label: 'Total', stats: report.total },
    ];
    this.columns.set(columns);

    // Le sommet peut être le début de la fenêtre et non une bougie : c'est
    // `report.from` qui le datera alors — voir `drawdownWindow`.
    // La référence a droit aux mêmes lignes que les côtés : comparer deux
    // rendements sans comparer deux risques flatte celui qui en a pris le plus.
    const hold = report.hold;

    this.drawdownRows.set([
      ...columns.map((column) => ({
        label: column.label,
        depthPercent: column.stats.maxDrawdown.depthPercent,
        window: drawdownWindow(column.stats.maxDrawdown, report.from),
      })),
      ...(hold
        ? [
            {
              label: HOLD_LABEL,
              depthPercent: hold.maxDrawdown.depthPercent,
              window: drawdownWindow(hold.maxDrawdown, report.from),
            },
          ]
        : []),
    ]);

    // Seules les colonnes encore sous leur sommet : lister « at its peak » pour
    // les autres ferait trois lignes là où l'absence suffit, et le bloc dit déjà
    // en une phrase quand il n'y a plus personne sous l'eau.
    this.underwaterRows.set(
      [
        ...columns.map((column) => ({
          label: column.label,
          current: column.stats.currentDrawdown,
        })),
        ...(hold ? [{ label: HOLD_LABEL, current: hold.currentDrawdown }] : []),
      ].flatMap(({ label, current }) => {
        const window = underwaterWindow(current, report.from, report.to);
        return window === null ? [] : [{ label, window }];
      }),
    );

    this.curve.set(
      equityLines(report, sides).map((line) => ({
        id: line.id,
        points: line.points,
        // `emphasis` décide du trait plein : le total, la référence restant en pointillés.
        emphasis: line.id === 'total',
        color:
          line.id === 'total'
            ? this.color()
            : line.id === 'hold'
              ? HOLD_COLOR
              : line.id === 'LONG'
                ? POSITION_COLORS.long
                : POSITION_COLORS.short,
      })),
    );

    this.tradesNewestFirst.set([...report.trades].reverse());

    const forming = this.formingOpenTime();
    this.lastPointProvisional.set(forming !== null && report.equity.at(-1)?.time === forming);
  }

  lineLabel(id: string): string {
    if (id === 'total') return 'Total';
    if (id === 'hold') return HOLD_LABEL;
    return SIDE_LABELS[id as PositionSide];
  }

  /**
   * L'explication d'un trade ou d'une position ouverte, par-dessus le rapport. La position part telle
   * que le rapport l'a rendue : le bot la compare au rejeu, et refuse d'en expliquer une autre.
   */
  async explain(position: ExplainedPosition): Promise<void> {
    const { side, entryTime, entryPrice, entryCause, exits } = position;
    const modal = await this.modalCtrl.create({
      component: TradeExplanationModalComponent,
      componentProps: {
        name: () => this.name(),
        strategyId: () => this.strategyId(),
        strategy: () => this.strategy(),
        request: () => this.request(),
        position: () => ({ side, entryTime, entryPrice, entryCause, exits }),
      },
    });
    await modal.present();
  }

  close(): void {
    this.modalCtrl.dismiss(null, 'cancel');
  }

  focus(position: BacktestFocus): void {
    const focus: BacktestFocus = { entryTime: position.entryTime, exitTime: position.exitTime };
    this.modalCtrl.dismiss(focus, 'focus');
  }
}
