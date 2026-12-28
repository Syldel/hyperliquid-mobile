import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { ModalController } from '@ionic/angular/standalone';
import { BotService } from '@services/bot.service';
import type { StrategyBlock, StrategyDocument } from '../../models/strategy-document.model';
import type { ImportReview, ReviewedImport } from '../../services/strategy-import.service';
import { StrategyImportModalComponent } from './strategy-import-modal.component';

const EMA_21_CROSS = {
  exitBehavior: 'STRATEGY_SIGNAL',
  long: {
    signals: {
      enabled: true,
      entry: {
        type: 'logical',
        operator: 'AND',
        conditions: [
          {
            type: 'cross',
            left: { type: 'price', field: 'close' },
            right: { type: 'indicator', name: 'ema', period: 21 },
            direction: 'UP',
          },
        ],
      },
    },
  },
} as unknown as StrategyBlock;

const DOCUMENT: StrategyDocument = {
  id: 'st_1',
  name: 'Trend',
  block: EMA_21_CROSS,
  createdAt: 1,
  updatedAt: 1,
  schemaVersion: 2,
};

const reviewed = (change: Partial<ReviewedImport> = {}): ReviewedImport => ({
  document: DOCUMENT,
  outcome: 'added',
  originalName: 'Trend',
  originDropped: false,
  draft: [],
  ...change,
});

describe('StrategyImportModalComponent', () => {
  let fixture: ComponentFixture<StrategyImportModalComponent>;

  const show = (review: Partial<ImportReview>): string => {
    fixture = TestBed.createComponent(StrategyImportModalComponent);
    fixture.componentRef.setInput('review', {
      decisions: [],
      refused: [],
      parametersChecked: true,
      ...review,
    });
    fixture.detectChanges();
    return text();
  };
  /** Chaque bloc de texte séparé d'une espace : Angular retire celles du gabarit. */
  const text = () =>
    [...(fixture.nativeElement as HTMLElement).querySelectorAll('h2, h3, p, li, dt, dd')]
      .map((element) => element.textContent!.trim().replace(/\s+/g, ' '))
      .join(' ');
  const importButton = () =>
    (fixture.nativeElement as HTMLElement).querySelector<HTMLElement>('ion-footer ion-button');

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [
        {
          provide: BotService,
          useValue: {
            ruleBuilderGrammar: () => null,
            exitBehaviorLabels: () => ({ STRATEGY_SIGNAL: 'Exit on signal' }),
          },
        },
      ],
    });
  });

  it('reads a strategy back, values included, before anything is written', () => {
    const shown = show({ decisions: [reviewed()] });

    expect(shown).toContain('Trend New Long');
    expect(shown).toContain('close crosses above EMA(21)');
    expect(shown).toContain('A signal closes a long position when');
    expect(shown).toContain('Exit on signal');
  });

  it('confirms or cancels, and counts what would be written', () => {
    show({ decisions: [reviewed(), reviewed({ outcome: 'copied' })] });
    const { dismissed } = TestBed.inject(ModalController) as unknown as {
      dismissed: { role?: string }[];
    };
    dismissed.length = 0;

    expect(importButton()?.textContent).toContain('Import 2 strategies');
    importButton()!.click();
    void fixture.componentInstance.cancel();

    expect(dismissed.map((one) => one.role)).toEqual(['confirm', 'cancel']);
  });

  it('offers no import when nothing would be written', () => {
    const shown = show({
      decisions: [reviewed({ outcome: 'already-present' })],
      refused: [{ title: '“Bare”', reasons: ['No period.'] }],
    });

    expect(importButton()).toBeNull();
    expect(shown).toContain('Already in your library');
    expect(shown).toContain('“Bare” Not imported No period.');
    // Rien ne sera écrit de la première : la relire n'aurait pas d'objet.
    expect(shown).not.toContain('EMA(21)');
  });

  it('says a draft is one, and what the bot would refuse', () => {
    expect(show({ decisions: [reviewed({ draft: ['Nothing can act.'] })] })).toContain(
      'Draft: the bot would refuse it as it is. Nothing can act.',
    );
  });

  it('counts the reasons it does not list', () => {
    const reasons = Array.from({ length: 24 }, (_, index) => `Reason ${index + 1}.`);
    const shown = show({ refused: [{ title: '“Trial”', reasons }] });

    expect(shown).toContain('Reason 5. And 19 more.');
    expect(shown).not.toContain('Reason 6.');
  });

  it('says what could not be checked without the bot', () => {
    expect(show({ decisions: [reviewed()], parametersChecked: false })).toContain(
      'The bot did not answer',
    );
    expect(show({ decisions: [reviewed()] })).not.toContain('The bot did not answer');
  });

  it('says a copy, and an origin left aside', () => {
    const shown = show({ decisions: [reviewed({ outcome: 'copied', originDropped: true })] });

    expect(shown).toContain('Kept as a copy');
    expect(shown).toContain('without its marketplace origin');
  });
});
