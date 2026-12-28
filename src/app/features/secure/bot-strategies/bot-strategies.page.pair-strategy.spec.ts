import { FakeLibrary } from '@shared/testing/fake-library';
import { TestBed } from '@angular/core/testing';
import { AuthService } from '@auth/auth.service';
import { ModalController } from '@ionic/angular/standalone';
import { BotService } from '@services/bot.service';
import { HyperliquidMarketService } from '@services/hyperliquid-market.service';
import { PairsApiService } from '@services/pairs-api.service';
import { UserService } from '@services/user.service';
import type {
  IExchangePair,
  LogicalGroup,
  ProtectiveOrderEntry,
  StrategyMeta,
} from '@syldel/trading-shared-types';
import { FakePairsApi, pairRecord } from '@shared/testing/fake-pairs-api';
import { firstValueFrom, of } from 'rxjs';
import { StrategyBuilderModalComponent } from '../strategies/components/strategy-builder-modal/strategy-builder-modal.component';
import type { StrategyDocument } from '../strategies/models/strategy-document.model';
import { BotStrategiesPage } from './bot-strategies.page';
import { TradingPairModalComponent } from './components/trading-pair-modal/trading-pair-modal.component';

/**
 * Le geste de la carte (étape 4d) : le bouton glissé ouvre le builder sur la copie de stratégie de
 * la paire, et l'enregistre au compte au retour — régler un stop reste un seul geste, comme du
 * temps de la modale Protective, qu'il remplace.
 *
 * Ce qui est gardé : le builder s'ouvre sur la paire et sur les branches du **catalogue** (aucune
 * pour une stratégie codée), et ce qui s'écrit garde l'enveloppe de la paire — un builder qui
 * rendrait un document de la bibliothèque ne doit pas changer la stratégie choisie.
 */
const ABOVE_100: LogicalGroup = {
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
};

const STOP: ProtectiveOrderEntry = {
  tpsl: 'sl',
  anchor: { source: 'ENTRY' },
  distance: { unit: 'ATR', value: 1.5 },
  sizePercent: 100,
};

// Les branches que le bot déclare pour `advanced-rules` (`advanced-rules.definition.ts`), réduites
// au côté long : c'est ce qui fait d'une stratégie une stratégie à règles.
const ADVANCED_RULES = {
  name: 'Advanced Logical Rules',
  shortname: 'advanced-rules',
  parameters: [
    { id: 'long.entry', label: 'Long Entry Rules', type: 'rule-builder', defaultValue: null },
    { id: 'long.exit', label: 'Long Exit Rules', type: 'rule-builder', defaultValue: null },
  ],
} as StrategyMeta;

const ORACLE_FLOW: StrategyMeta = {
  name: 'Oracle Flow Reversion',
  shortname: 'oracle-flow-reversion',
};

const CODED: IExchangePair = {
  name: 'xyz:BRENTOIL',
  ratio: 10,
  interval: '60',
  enabled: true,
  strategy: {
    name: 'Oracle Flow Reversion',
    shortname: 'oracle-flow-reversion',
    exitBehavior: 'NEVER',
    settings: { lookback: 20 },
    long: { protective: [STOP] },
  },
};

const RULED: IExchangePair = {
  name: 'BTC',
  ratio: 12,
  interval: '60',
  enabled: true,
  strategy: {
    name: 'Breakout',
    shortname: 'advanced-rules',
    exitBehavior: 'STRATEGY_SIGNAL',
    long: { signals: { enabled: true, entry: ABOVE_100 }, protective: [STOP] },
  },
};

const CODED_ID = 'pr_00000000000000000000000d';
const RULED_ID = 'pr_00000000000000000000000e';

interface BuilderProps {
  initialDocument: () => StrategyDocument;
  branches: () => readonly { id: string }[];
  pairCopy: () => { pairName: string; envelope: { shortname: string } };
}

describe('BotStrategiesPage — the strategy of a pair, from its card', () => {
  let page: BotStrategiesPage;
  let fake: FakePairsApi;
  let create: ReturnType<typeof vi.fn>;
  let answer: { data: unknown; role: string };
  let catalogue: Record<string, StrategyMeta[]> | null;

  const opened = () =>
    create.mock.calls.at(-1)?.[0] as { component: unknown; componentProps: BuilderProps };

  beforeEach(async () => {
    fake = new FakePairsApi([
      pairRecord(CODED, { id: CODED_ID }),
      pairRecord(RULED, { id: RULED_ID }),
    ]);
    answer = { data: undefined, role: 'cancel' };
    catalogue = { hyperliquid: [ORACLE_FLOW, ADVANCED_RULES] };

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
            strategiesByExchange: () => catalogue,
            getExchangeFormMetadata: () => of({}),
            validateStrategy: () => of({ valid: true, issues: [] }),
          },
        },
        {
          provide: HyperliquidMarketService,
          useValue: { getPerpDexs: () => of([]), getPerpMeta: () => of({ universe: [] }) },
        },
        { provide: AuthService, useValue: { isLoggedIn: () => true } },
      ],
    });

    create = vi.fn(async () => ({
      present: async () => {},
      onDidDismiss: async () => answer,
    }));
    (TestBed.inject(ModalController) as unknown as { create: typeof create }).create = create;

    page = TestBed.runInInjectionContext(() => new BotStrategiesPage());
    page.onLoaded(await firstValueFrom(page.fetchFn()));
  });

  const record = (id: string) => page.records().find((pair) => pair.id === id)!;

  // Une paire dont on ne voit pas les latents se lit comme une paire qui n'attend rien au carnet.
  it('shows on the card which rules and which latent entries are on', () => {
    const latent = {
      orderType: 'limit' as const,
      anchor: { source: 'MARKET' as const },
      distance: { unit: 'ATR' as const, value: 1 },
      sizePercent: 50,
    };
    const both = { ...RULED.strategy!, short: { latent: [latent, { ...latent, enabled: false }] } };

    expect(page.stateRows({ ...RULED, strategy: both })).toEqual([
      { title: 'Rules', sides: [{ label: 'Long on', tone: 'success', active: true }] },
      { title: 'Latents', sides: [{ label: 'Short 1 of 2', tone: 'danger', active: true }] },
    ]);
    expect(page.stateRows(CODED)).toEqual([]);
  });

  it('opens the builder on the copy of a coded pair, with no branch and no signal', async () => {
    await page.openPairStrategy('hyperliquid', record(CODED_ID));

    expect(opened().component).toBe(StrategyBuilderModalComponent);
    const props = opened().componentProps;
    expect(props.branches()).toEqual([]);
    expect(props.pairCopy()).toMatchObject({
      pairName: 'xyz:BRENTOIL',
      envelope: { shortname: 'oracle-flow-reversion' },
    });
    expect(props.initialDocument().block).toEqual({
      exitBehavior: 'NEVER',
      long: { protective: [STOP] },
    });
  });

  it('opens a rule pair with the branches of the catalogue and its signals', async () => {
    await page.openPairStrategy('hyperliquid', record(RULED_ID));

    const props = opened().componentProps;
    expect(props.branches().map((branch) => branch.id)).toEqual(['long.entry', 'long.exit']);
    expect(props.initialDocument().block.long?.signals).toEqual({
      enabled: true,
      entry: ABOVE_100,
    });
  });

  // Ce que le builder rend est un bloc ; le nom, le `shortname` et les réglages restent ceux de la
  // paire — c'est la modale de paire, non le builder, qui choisit la stratégie.
  it('writes the block the builder returns, under the strategy of the pair', async () => {
    const tighter: ProtectiveOrderEntry = { ...STOP, distance: { unit: 'ATR', value: 1 } };
    const returned: StrategyDocument = {
      id: 'st_copy',
      name: 'Something else',
      block: { exitBehavior: 'EXIT_ON_PROFIT_ONLY', long: { protective: [tighter] } },
      createdAt: 1,
      updatedAt: 1,
      schemaVersion: 2,
    };
    answer = { data: returned, role: 'confirm' };

    await page.openPairStrategy('hyperliquid', record(CODED_ID));

    expect(fake.writes).toHaveLength(1);
    expect(fake.writes[0]).toMatchObject({ method: 'PUT', id: CODED_ID });
    const written = record(CODED_ID);
    expect(written).toEqual(fake.records[0]);
    expect(written.strategy).toEqual({
      name: 'Oracle Flow Reversion',
      shortname: 'oracle-flow-reversion',
      exitBehavior: 'EXIT_ON_PROFIT_ONLY',
      settings: { lookback: 20 },
      long: { protective: [tighter] },
    });
  });

  it('writes nothing when the builder is dismissed', async () => {
    await page.openPairStrategy('hyperliquid', record(CODED_ID));

    expect(fake.writes).toEqual([]);
  });

  // Sans entrée de catalogue, rien ne dit si la stratégie a des règles : c'est la modale de paire
  // qui le dit et fait choisir, plutôt qu'un builder ouvert sur une supposition.
  it('opens the pair form when the catalogue does not serve the strategy', async () => {
    catalogue = { hyperliquid: [ADVANCED_RULES] };

    await page.openPairStrategy('hyperliquid', record(CODED_ID));

    expect(opened().component).toBe(TradingPairModalComponent);
  });
});
