import { TestBed } from '@angular/core/testing';
import type { StrategyValidationResult } from '@syldel/trading-shared-types';
import { BotService } from '@services/bot.service';
import { of, throwError, type Observable } from 'rxjs';
import type { StrategyDocument } from '../models/strategy-document.model';
import { StrategyImportService } from './strategy-import.service';

const CATALOGUE = {
  indicators: [
    {
      name: 'ema',
      parameters: [{ type: 'number', name: 'period', label: 'Period', defaultValue: 9 }],
    },
  ],
};

/** Une stratégie lisible, dont l'EMA porte les champs donnés. */
const strategy = (name: string, ema: Record<string, unknown> = { period: 21 }) => ({
  name,
  block: {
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
              right: { type: 'indicator', name: 'ema', ...ema },
              direction: 'UP',
            },
          ],
        },
      },
    },
  },
});

describe('StrategyImportService', () => {
  let asked: string[];
  let catalogue: () => Observable<unknown>;
  let verdict: () => Observable<StrategyValidationResult>;

  const read = (pasted: unknown, existing: StrategyDocument[] = []) =>
    TestBed.inject(StrategyImportService).read(JSON.stringify(pasted), existing);

  beforeEach(() => {
    asked = [];
    catalogue = () => of(CATALOGUE);
    verdict = () => of({ valid: true, issues: [] });
    TestBed.configureTestingModule({
      providers: [
        {
          provide: BotService,
          useValue: {
            getExchangeFormMetadata: () => catalogue(),
            validateStrategy: (sent: { name: string }) => {
              asked.push(sent.name);
              return verdict();
            },
          },
        },
      ],
    });
  });

  it('lets a readable strategy in without asking the bot', async () => {
    const review = await read(strategy('Good'));

    expect(review.decisions.map((one) => one.outcome)).toEqual(['added']);
    expect(review.refused).toEqual([]);
    expect(asked).toEqual([]);
  });

  it('refuses one strategy and keeps the others, each under its name', async () => {
    const review = await read([strategy('Bare', {}), strategy('Good'), { name: 'Empty' }]);

    expect(review.decisions.map((one) => one.document.name)).toEqual(['Good']);
    expect(review.refused.map((one) => one.title)).toEqual(['“Empty”', '“Bare”']);
  });

  it('says of a draft that it is one, on the right strategy', async () => {
    const review = await read([
      strategy('Good'),
      { name: 'Draft', block: { exitBehavior: 'STRATEGY_SIGNAL' } },
    ]);

    expect(review.decisions.map((one) => one.draft.length)).toEqual([0, 1]);
  });

  /** Un champ inconnu d'ici peut être neuf côté bot : c'est lui qui tranche. */
  describe('on a field this app does not know', () => {
    const unknown = strategy('Newer', { period: 21, smoothing: 2 });

    it('follows the bot when it knows the field', async () => {
      expect((await read(unknown)).decisions).toHaveLength(1);
      expect(asked).toEqual(['Newer']);
    });

    it('follows the bot when it refuses', async () => {
      const message = 'Unknown field "smoothing" at strategy.long.';
      verdict = () =>
        of({ valid: false, issues: [{ code: 'UNKNOWN_FIELD', path: 'strategy.long', message }] });

      expect((await read(unknown)).refused).toEqual([
        { title: '“Newer”', reasons: ['Unknown field "smoothing" at block.long.'] },
      ]);
    });

    it('refuses when the bot does not answer, says so, and does not ask again', async () => {
      verdict = () => throwError(() => new Error('offline'));

      const { refused, decisions } = await read([unknown, { ...unknown, name: 'Other' }]);

      expect(decisions).toEqual([]);
      expect(refused).toHaveLength(2);
      expect(refused[0]?.reasons.at(-1)).toContain('the bot did not answer');
      expect(asked).toEqual(['Newer']);
    });
  });

  it('still reads when the catalogue is out of reach, and says what was not checked', async () => {
    catalogue = () => throwError(() => new Error('offline'));

    const review = await read(strategy('Bare', {}));

    expect(review.decisions).toHaveLength(1);
    expect(review.parametersChecked).toBe(false);
  });

  it('asks the bot for nothing when the text holds no strategy', async () => {
    catalogue = () => {
      throw new Error('must not be read');
    };

    const review = await read({ strategies: [] });

    expect(review.decisions).toEqual([]);
    expect(review.refused).toHaveLength(1);
  });
});
