import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import {
  IonButton,
  IonButtons,
  IonContent,
  IonFooter,
  IonHeader,
  IonTitle,
  IonToolbar,
  ModalController,
} from '@ionic/angular/standalone';
import { BotService } from '@services/bot.service';
import { strategyReadback } from '../../domain/strategy-readback.util';
import { documentsToWrite, type ImportOutcome } from '../../domain/strategy-transfer.util';
import type { ImportReview } from '../../services/strategy-import.service';

/** Au-delà, une stratégie mal écrite d'un bout à l'autre remplirait des écrans de la même faute. */
const MAX_REASONS = 5;

const OUTCOMES: Readonly<Record<ImportOutcome, string>> = {
  added: 'New',
  copied: 'Kept as a copy: another strategy has its id',
  'already-present': 'Already in your library: nothing to import',
};

/**
 * Ce que l'app a compris d'un texte collé, **avant** de l'écrire : ce qu'elle refuse et pourquoi,
 * puis chaque stratégie relue en clair. C'est là que se voit une valeur valide mais fausse, un 9 à
 * la place d'un 21.
 *
 * Rend le rôle `confirm` quand l'utilisateur importe ; l'écriture reste à la page.
 */
@Component({
  selector: 'app-strategy-import-modal',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [IonHeader, IonToolbar, IonTitle, IonButtons, IonButton, IonContent, IonFooter],
  templateUrl: './strategy-import-modal.component.html',
  styleUrls: ['./strategy-import-modal.component.scss'],
})
export class StrategyImportModalComponent {
  private readonly modalCtrl = inject(ModalController);
  private readonly bot = inject(BotService);

  readonly review = input.required<ImportReview>();

  readonly refused = computed(() =>
    this.review().refused.map(({ title, reasons }) => ({
      title,
      reasons: reasons.slice(0, MAX_REASONS),
      more: Math.max(0, reasons.length - MAX_REASONS),
    })),
  );

  readonly strategies = computed(() => {
    const grammar = this.bot.ruleBuilderGrammar() ?? undefined;
    const exitBehaviors = this.bot.exitBehaviorLabels();

    return this.review().decisions.map(({ document, outcome, draft, originDropped }) => ({
      name: document.name,
      description: document.description,
      outcome: OUTCOMES[outcome],
      originDropped,
      draft,
      // Déjà rangée : rien n'est écrit, il n'y a rien à relire.
      exitBehavior:
        outcome === 'already-present'
          ? null
          : (exitBehaviors[document.block.exitBehavior] ?? document.block.exitBehavior),
      sides: outcome === 'already-present' ? [] : strategyReadback(document.block, grammar),
    }));
  });

  readonly toImport = computed(() => documentsToWrite(this.review().decisions).length);

  cancel(): Promise<boolean> {
    return this.modalCtrl.dismiss(undefined, 'cancel');
  }

  confirm(): Promise<boolean> {
    return this.modalCtrl.dismiss(undefined, 'confirm');
  }
}
