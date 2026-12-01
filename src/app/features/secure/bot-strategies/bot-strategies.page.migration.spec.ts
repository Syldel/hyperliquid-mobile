import { FakeLibrary } from '@shared/testing/fake-library';
import { TestBed } from '@angular/core/testing';
import { AuthService } from '@auth/auth.service';
import { ModalController } from '@ionic/angular/standalone';
import { BotService } from '@services/bot.service';
import { HyperliquidMarketService } from '@services/hyperliquid-market.service';
import { PairsApiService } from '@services/pairs-api.service';
import { UserService } from '@services/user.service';
import { migrateLegacyPair, type IExchangePair } from '@syldel/trading-shared-types';
import { FakePairsApi, pairRecord } from '@shared/testing/fake-pairs-api';
import { firstValueFrom, of } from 'rxjs';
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
 *   par l'écriture de la paire, à la version lue.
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

const LEGACY_ID = 'pr_00000000000000000000000c';

describe('BotStrategiesPage — a pair in the pre-0.36.0 shape', () => {
  let page: BotStrategiesPage;
  let fake: FakePairsApi;
  let create: ReturnType<typeof vi.fn>;
  let answer: { data: unknown; role: string };

  beforeEach(async () => {
    fake = new FakePairsApi([pairRecord(LEGACY_PAIR, { id: LEGACY_ID })]);
    answer = { data: undefined, role: 'cancel' };

    TestBed.configureTestingModule({
      providers: [
        ...new FakeLibrary().providers,
        { provide: PairsApiService, useValue: fake },
        {
          provide: UserService,
          useValue: {
            getMe: () => of({ tradingSettings: { hyperliquid: { enabled: true, pairs: [] } } }),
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
    page.onLoaded(await firstValueFrom(page.fetchFn()));
  });

  const legacy = () => page.records()[0];

  const openedComponent = () => (create.mock.calls.at(-1)?.[0] as { component: unknown }).component;

  it('recognises the pair as legacy', () => {
    expect(page.isLegacy(legacy())).toBe(true);
  });

  it('opens the migration instead of the pair form', async () => {
    await page.openEditModal('hyperliquid', legacy());

    expect(openedComponent()).toBe(LegacyMigrationModalComponent);
    expect(create.mock.calls.some(([o]) => o.component === TradingPairModalComponent)).toBe(false);
  });

  it('opens the migration instead of the strategy builder', async () => {
    await page.openPairStrategy('hyperliquid', legacy());

    expect(openedComponent()).toBe(LegacyMigrationModalComponent);
    expect(create.mock.calls.some(([o]) => o.component === StrategyBuilderModalComponent)).toBe(
      false,
    );
  });

  it('opens the migration from the warning on the card', async () => {
    page.fixPair('hyperliquid', legacy(), new Event('click'));
    await vi.waitFor(() => expect(create).toHaveBeenCalled());

    expect(openedComponent()).toBe(LegacyMigrationModalComponent);
  });

  it('writes the migrated pair to the account once accepted', async () => {
    const migrated = migrateLegacyPair(LEGACY_PAIR).pair;
    answer = { data: { pair: migrated }, role: 'confirm' };

    await page.openMigration('hyperliquid', legacy());

    expect(fake.writes).toEqual([
      { method: 'PUT', id: LEGACY_ID, body: { pair: migrated, expectedVersion: 1 } },
    ]);
    const written = page.records()[0];
    expect(written).toEqual(fake.records[0]);
    expect(page.isLegacy(written)).toBe(false);
    expect(written.strategy?.exitBehavior).toBe('EXIT_ON_PROFIT_ONLY');
  });

  it('writes nothing when the migration is dismissed', async () => {
    await page.openMigration('hyperliquid', legacy());

    expect(fake.writes).toEqual([]);
    expect(page.isLegacy(legacy())).toBe(true);
  });
});
