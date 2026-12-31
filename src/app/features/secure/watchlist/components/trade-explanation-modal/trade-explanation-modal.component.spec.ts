import { HttpErrorResponse } from '@angular/common/http';
import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { BotService } from '@services/bot.service';
import { ChartAnalysisService } from '@services/chart-analysis.service';
import type {
  ExplainedPosition,
  IExchangeStrategy,
  TradeExplanation,
  TradeExplanationRequest,
} from '@syldel/trading-shared-types';
import { of, throwError, type Observable } from 'rxjs';
import { TradeExplanationModalComponent } from './trade-explanation-modal.component';

/**
 * La modale ne décide rien : elle renvoie au bot la requête du rapport et la position, et pose ce qu'il
 * rend sur l'arbre envoyé. Ce qui se vérifie ici : ce qui part, ce qui s'affiche, et qu'un refus — du
 * bot ou d'une explication qui ne suit pas l'arbre — se dit au lieu d'un arbre faux.
 */

const H = 3_600_000;

const STRATEGY: IExchangeStrategy = {
  name: 'S',
  shortname: 'advanced-rules',
  exitBehavior: 'STRATEGY_SIGNAL',
  long: {
    signals: {
      enabled: true,
      entry: {
        type: 'logical',
        operator: 'AND',
        conditions: [
          {
            type: 'comparison',
            operator: 'GT',
            left: { type: 'price', field: 'close' },
            right: { type: 'number', value: 105 },
          },
        ],
      },
    },
  },
};

const REQUEST = { symbol: 'xyz:BRENTOIL', interval: '60', startTime: H, endTime: 9 * H } as const;

const POSITION: ExplainedPosition = {
  side: 'LONG',
  entryTime: 2 * H,
  entryPrice: 110,
  entryCause: { kind: 'signal', branches: null },
  exits: [
    {
      time: 3 * H,
      price: 100,
      fraction: 1,
      reason: 'signal',
      cause: {
        kind: 'entry-no-longer-true',
        decidedAt: 3 * H,
        ceased: ['rules.long.entry.conditions[0]'],
      },
      role: 'taker',
      decidedByConvention: false,
    },
  ],
};

const trace = (time: number, verdict: boolean, close: number) => ({
  rule: 'rules.long.entry',
  time,
  root: {
    type: 'logical' as const,
    operator: 'AND' as const,
    verdict,
    children: [{ type: 'comparison' as const, verdict, left: close, right: 105 }],
  },
});

const EXPLANATION: TradeExplanation = {
  strategyId: 's1',
  entry: trace(2 * H, true, 110),
  exits: [
    {
      kind: 'entry-no-longer-true',
      before: trace(2 * H, true, 110),
      after: trace(3 * H, false, 100),
    },
  ],
  candlesAgeMs: 0,
};

describe('TradeExplanationModalComponent', () => {
  let fixture: ComponentFixture<TradeExplanationModalComponent>;
  let sent: TradeExplanationRequest[];
  let answer: () => Observable<TradeExplanation>;

  async function mount(position: ExplainedPosition = POSITION): Promise<HTMLElement> {
    fixture = TestBed.createComponent(TradeExplanationModalComponent);
    fixture.componentRef.setInput('name', 'EMA cross');
    fixture.componentRef.setInput('strategyId', 's1');
    fixture.componentRef.setInput('strategy', STRATEGY);
    fixture.componentRef.setInput('request', REQUEST);
    fixture.componentRef.setInput('position', position);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    return fixture.nativeElement as HTMLElement;
  }

  beforeEach(() => {
    sent = [];
    answer = () => of(EXPLANATION);
    TestBed.configureTestingModule({
      imports: [TradeExplanationModalComponent],
      providers: [
        {
          provide: ChartAnalysisService,
          useValue: {
            explain: (req: TradeExplanationRequest) => {
              sent.push(req);
              return answer();
            },
          },
        },
        { provide: BotService, useValue: { ruleBuilderGrammar: signal(null) } },
      ],
    });
  });

  // La même pastille que la ligne du rapport qu'on vient de toucher.
  it('writes the side with the badge of the order lists', async () => {
    const side = (host: HTMLElement) =>
      host.querySelector('app-side-badge ion-badge')?.textContent?.trim();
    expect(side(await mount())).toBe('LONG');
    expect(side(await mount({ ...POSITION, side: 'SHORT' }))).toBe('SHORT');
  });

  it('sends the request of the report as it was, with the position and its strategy', async () => {
    await mount();

    expect(sent).toEqual([{ ...REQUEST, explain: { strategyId: 's1', position: POSITION } }]);
  });

  it('shows each rule that decided, condition by condition, with what it compared', async () => {
    const host = await mount();

    const titles = [...host.querySelectorAll('h2')].map((h) => h.textContent?.trim());
    expect(titles).toEqual(['Entry · Signal entry', 'Exit · entry ended']);
    const rows = [...host.querySelectorAll('.trace li')].map((li) =>
      [...li.querySelectorAll('.verdict, .trace__label, .trace__values')]
        .map((part) => part.textContent?.replace(/\s+/g, ' ').trim())
        .join(' '),
    );
    expect(rows).toEqual([
      '✓ AND',
      '✓ close > 105 110 vs 105',
      '✗ AND',
      '✗ close > 105 100 vs 105 held on the candle before: 110 vs 105',
    ]);
  });

  // Le refus du bot dit pourquoi, et quoi faire : la dernière bougie était encore en cours.
  it("says why the bot refused, in the bot's words", async () => {
    answer = () =>
      throwError(
        () =>
          new HttpErrorResponse({
            status: 409,
            error: {
              statusCode: 409,
              message:
                'The LONG position entered at 7200000 is not the same in the replay. Reload the chart.',
            },
          }),
      );

    const host = await mount();

    expect(host.querySelector('app-notice[data-tone="danger"]')?.textContent).toContain(
      'is not the same in the replay. Reload the chart.',
    );
    expect(host.querySelector('.trace')).toBeNull();
  });

  // Une explication qui ne suit pas l'arbre affiché : aucune valeur en face de la mauvaise condition.
  it('shows no tree for an explanation that does not match the rule sent', async () => {
    answer = () => of({ ...EXPLANATION, exits: [] });

    const host = await mount();

    expect(host.querySelector('app-notice[data-tone="danger"]')?.textContent).toContain(
      'The explanation has 0 exit(s) for a position with 1.',
    );
    expect(host.querySelector('.trace')).toBeNull();
  });
});
