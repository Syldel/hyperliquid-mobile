import { TestBed } from '@angular/core/testing';
import { AuthService } from '@auth/auth.service';
import { ModalController } from '@ionic/angular/standalone';
import { BotService } from '@services/bot.service';
import { HyperliquidMarketService } from '@services/hyperliquid-market.service';
import { UserService } from '@services/user.service';
import {
  migrateLegacyPair,
  type ExternalUser,
  type IExchange,
  type IExchangePair,
} from '@syldel/trading-shared-types';
import { of } from 'rxjs';
import { StrategyBuilderModalComponent } from '../strategies/components/strategy-builder-modal/strategy-builder-modal.component';
import { BotStrategiesPage } from './bot-strategies.page';
import { LegacyMigrationModalComponent } from './components/legacy-migration-modal/legacy-migration-modal.component';
import { TradingPairModalComponent } from './components/trading-pair-modal/trading-pair-modal.component';

/**
 * Une paire de l'ancienne forme (avant trading-shared-types 0.36.0) que le bot
 * refuse désormais. Ce que la page doit garantir :
 *
 * - aucune modale d'édition ne s'ouvre dessus — elles reconduisent latents et
 *   protections côté par côté, et les perdraient ;
 * - la migration se montre avant d'être écrite, et n'est écrite qu'acceptée,
 *   par l'enregistrement de toute modification.
 */
const LEGACY_PAIR = {
  name: 'BTC',
  ratio: 12,
  interval: '60',
  enabled: true,
  exitBehavior: 'EXIT_ON_PROFIT_ONLY',
  strategy: {
    name: 'Breakout',
    shortname: 'advanced-rules',
    rules: {
      long: {
        entry: {
          type: 'logical',
          operator: 'AND',
          conditions: [
            {
              type: 'comparison',
              left: { type: 'price', field: 'close' },
              operator: 'GT',
              right: { type: 'number', value: 100 },
            },
          ],
        },
      },
    },
    protective: {
      entries: [
        {
          tpsl: 'sl',
          anchor: { source: 'ENTRY' },
          distance: { unit: 'ATR', value: 1.5 },
          sizePercent: 100,
        },
      ],
    },
  },
} as unknown as IExchangePair;

const settings = (): Record<string, IExchange> =>
  ({
    hyperliquid: { name: 'hyperliquid', enabled: true, pairs: [LEGACY_PAIR] },
  }) as unknown as Record<string, IExchange>;

describe('BotStrategiesPage — a pair in the pre-0.36.0 shape', () => {
  let page: BotStrategiesPage;
  let sent: Record<string, IExchange>[];
  let create: ReturnType<typeof vi.fn>;
  let answer: { data: unknown; role: string };

  beforeEach(() => {
    vi.useFakeTimers();
    sent = [];
    answer = { data: undefined, role: 'cancel' };

    TestBed.configureTestingModule({
      providers: [
        {
          provide: UserService,
          useValue: {
            getMe: () => of({ tradingSettings: settings() }),
            updateStrategy: (tradingSettings: Record<string, IExchange>) => {
              sent.push(tradingSettings);
              return of({});
            },
          },
        },
        {
          provide: BotService,
          useValue: {
            exitBehaviorLabels: () => ({}),
            strategiesByExchange: () => null,
            getExchangeFormMetadata: () => of({}),
          },
        },
        {
          provide: HyperliquidMarketService,
          useValue: { getPerpDexs: () => of([]), getPerpMeta: () => of({ universe: [] }) },
        },
        { provide: AuthService, useValue: { isLoggedIn: () => true } },
      ],
    });

    // Une modale qui rend ce que le scénario lui dit de rendre.
    create = vi.fn(async () => ({
      present: async () => {},
      onDidDismiss: async () => answer,
    }));
    (TestBed.inject(ModalController) as unknown as { create: typeof create }).create = create;

    page = TestBed.runInInjectionContext(() => new BotStrategiesPage());
    page.user.set({ tradingSettings: settings() } as ExternalUser);
  });

  afterEach(() => vi.useRealTimers());

  const openedComponent = () => (create.mock.calls.at(-1)?.[0] as { component: unknown }).component;

  it('recognises the pair as legacy', () => {
    expect(page.isLegacy(LEGACY_PAIR)).toBe(true);
  });

  it('opens the migration instead of the pair form', async () => {
    await page.openEditModal('hyperliquid', LEGACY_PAIR);

    expect(openedComponent()).toBe(LegacyMigrationModalComponent);
    expect(create.mock.calls.some(([o]) => o.component === TradingPairModalComponent)).toBe(false);
  });

  it('opens the migration instead of the strategy builder', async () => {
    await page.openPairStrategy('hyperliquid', LEGACY_PAIR);

    expect(openedComponent()).toBe(LegacyMigrationModalComponent);
    expect(create.mock.calls.some(([o]) => o.component === StrategyBuilderModalComponent)).toBe(
      false,
    );
  });

  it('opens the migration from the warning on the card', async () => {
    page.fixPair('hyperliquid', LEGACY_PAIR, new Event('click'));
    await vi.waitFor(() => expect(create).toHaveBeenCalled());

    expect(openedComponent()).toBe(LegacyMigrationModalComponent);
  });

  it('writes the migrated pair to the account once accepted', async () => {
    const migrated = migrateLegacyPair(LEGACY_PAIR).pair;
    answer = { data: { pair: migrated }, role: 'confirm' };

    await page.openMigration('hyperliquid', LEGACY_PAIR);
    vi.advanceTimersByTime(1000);

    expect(sent).toHaveLength(1);
    const [written] = sent[0]['hyperliquid'].pairs;
    expect(written).toEqual(migrated);
    expect(page.isLegacy(written)).toBe(false);
    expect(written.strategy?.exitBehavior).toBe('EXIT_ON_PROFIT_ONLY');
  });

  it('writes nothing when the migration is dismissed', async () => {
    await page.openMigration('hyperliquid', LEGACY_PAIR);
    vi.advanceTimersByTime(1000);

    expect(sent).toHaveLength(0);
    expect(page.isLegacy(page.user()!.tradingSettings!['hyperliquid'].pairs[0])).toBe(true);
  });
});
