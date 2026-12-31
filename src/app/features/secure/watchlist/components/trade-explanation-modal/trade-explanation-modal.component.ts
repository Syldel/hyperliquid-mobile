import { HttpErrorResponse } from '@angular/common/http';
import { DatePipe, formatDate } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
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
  IonTitle,
  IonToolbar,
  ModalController,
} from '@ionic/angular/standalone';
import { BotService } from '@services/bot.service';
import { ChartAnalysisService } from '@services/chart-analysis.service';
import type {
  AnalysisRequest,
  ExplainedPosition,
  IExchangeStrategy,
  RuleVerdict,
} from '@syldel/trading-shared-types';
import { extractErrorMessage } from '@utils/hl-error.utils';
import { backtestSideBadge } from '@utils/order-labels.util';
import { firstValueFrom } from 'rxjs';
import { NoticeComponent } from '@shared/components/notice/notice.component';
import { SideBadgeComponent } from '@shared/components/side-badge/side-badge.component';
import { explanationSections, type ExplanationSection } from '../../utils/trade-explanation.util';

const VERDICT_GLYPHS: Record<'true' | 'false' | 'unknown', string> = {
  true: '✓',
  false: '✗',
  unknown: '?',
};

const VERDICT_NAMES: Record<'true' | 'false' | 'unknown', string> = {
  true: 'held',
  false: 'did not hold',
  unknown: 'not enough data to tell',
};

/**
 * Pourquoi un trade du backtest est entré et sorti : l'arbre de chaque règle qui a décidé, ✓ / ✗ / ?
 * à chaque condition, avec les valeurs comparées (étape 3b-2 de l'historique des trades).
 *
 * Ouverte depuis la modale du rapport, par-dessus elle. Le bot **rejoue** la requête qui a produit le
 * rapport (`POST /analysis/explain`) : rien n'est gardé entre deux, et le rapport ne porte pas ces
 * traces (elles pesaient jusqu'à 2,5 Kio par position).
 *
 * Un refus du bot se dit tel quel : le trade n'est plus dans le rejeu (la dernière bougie était encore
 * en cours), la requête n'est plus servie. Une explication qui ne correspond pas à l'arbre affiché est
 * refusée de même (`explanationSections`) — jamais une valeur en face de la mauvaise condition.
 */
@Component({
  selector: 'app-trade-explanation-modal',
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
    SideBadgeComponent,
    NoticeComponent,
  ],
  templateUrl: './trade-explanation-modal.component.html',
  styleUrls: ['./trade-explanation-modal.component.scss'],
})
export class TradeExplanationModalComponent implements OnInit {
  readonly name = input.required<string>();
  readonly strategyId = input.required<string>();
  /** Le bloc **envoyé** au bot : c'est sur ses règles que les traces se posent. */
  readonly strategy = input.required<IExchangeStrategy>();
  /** La requête qui a produit le rapport, sans `fresh` : le bot la rejoue telle quelle. */
  readonly request = input.required<Omit<AnalysisRequest, 'fresh'>>();
  readonly position = input.required<ExplainedPosition>();

  private readonly modalCtrl = inject(ModalController);
  private readonly analysis = inject(ChartAnalysisService);
  private readonly bot = inject(BotService);
  private readonly locale = inject(LOCALE_ID);

  readonly loading = signal(true);
  readonly error = signal<string | null>(null);
  readonly sections = signal<ExplanationSection[]>([]);

  readonly sideBadge = backtestSideBadge;
  readonly lastExitTime = () => this.position().exits.at(-1)?.time ?? null;

  async ngOnInit(): Promise<void> {
    const position = this.position();
    try {
      const explanation = await firstValueFrom(
        this.analysis.explain({
          ...this.request(),
          explain: { strategyId: this.strategyId(), position },
        }),
      );
      this.sections.set(
        explanationSections(position, explanation, this.strategy(), {
          grammar: this.bot.ruleBuilderGrammar() ?? undefined,
          timeLabel: (ms) => formatDate(ms, 'MMM d, HH:mm', this.locale),
        }),
      );
    } catch (error) {
      this.error.set(
        error instanceof HttpErrorResponse || error instanceof Error
          ? extractErrorMessage(error)
          : String(error),
      );
    } finally {
      this.loading.set(false);
    }
  }

  glyph(verdict: RuleVerdict): string {
    return VERDICT_GLYPHS[String(verdict) as keyof typeof VERDICT_GLYPHS];
  }

  verdictName(verdict: RuleVerdict): string {
    return VERDICT_NAMES[String(verdict) as keyof typeof VERDICT_NAMES];
  }

  close(): void {
    void this.modalCtrl.dismiss();
  }
}
