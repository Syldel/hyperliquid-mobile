import { FakeLibrary } from '@shared/testing/fake-library';
import { TestBed } from '@angular/core/testing';
import { AuthService } from '@auth/auth.service';
import { ModalController } from '@ionic/angular/standalone';
import { BotService } from '@services/bot.service';
import { HyperliquidMarketService } from '@services/hyperliquid-market.service';
import { PairsApiService } from '@services/pairs-api.service';
import { UserService } from '@services/user.service';
import type {
  AccountProfile,
  IExchangeStrategy,
  PairRecord,
  StrategyValidationResult,
} from '@syldel/trading-shared-types';
import { FakePairsApi, pairRecord } from '@shared/testing/fake-pairs-api';
import { Observable, of, throwError } from 'rxjs';
import { StrategyBuilderModalComponent } from '../strategies/components/strategy-builder-modal/strategy-builder-modal.component';
import { BotStrategiesPage } from './bot-strategies.page';
import { TradingPairModalComponent } from './components/trading-pair-modal/trading-pair-modal.component';

/**
 * Ce que ce fichier garde : **une paire dont le bot refuse la stratégie se signale comme non exécutée.**
 *
 * La liste ne signalait qu'une stratégie inconnue du catalogue. Une stratégie que le bot propose toujours, mais dont le
 * contenu est refusé (« Strategy rejected, no signal will be generated » dans son moteur), s'y affichait comme saine.
 * D'où le catalogue de ce double, qui sert les deux stratégies : seul le verdict de validation peut accuser une paire.
 *
 * Les verdicts sont ceux de `POST /exchanges/strategies/validate` pour les deux stratégies de `rabby_01` relevées ce
 * jour-là (voir `pair-validation-status.util.spec.ts`) ; une seule anomalie est recopiée ici.
 */
// Écrites dans la forme par côté (trading-shared-types 0.36.0) : une paire de
// l'ancienne forme ouvre la migration avant tout autre correctif.
const LEGACY: IExchangeStrategy = {
  name: 'Tol Langit ATR v7 Pro',
  shortname: 'tol-langit-atr-v7-pro',
  exitBehavior: 'STRATEGY_SIGNAL',
  long: { protective: [{ tpsl: 'sl', atrMultiplier: 1.5, sizePercent: 50 }] },
} as unknown as IExchangeStrategy;

const PLAIN: IExchangeStrategy = {
  name: 'Tol Langit ATR v7 AI Enhanced',
  shortname: 'tol-langit-atr-v7-ai-enhanced',
  exitBehavior: 'STRATEGY_SIGNAL',
};

const MISSING_ANCHOR_MESSAGE =
  'Missing anchor at strategy.long.protective[0].anchor. An order has to say where it sits: MARKET, ENTRY, EXPRESSION.';

const REFUSED: StrategyValidationResult = {
  valid: false,
  issues: [
    {
      code: 'MISSING_ANCHOR',
      path: 'strategy.long.protective[0].anchor',
      message: MISSING_ANCHOR_MESSAGE,
      allowed: ['MARKET', 'ENTRY', 'EXPRESSION'],
    },
  ],
};

const ACCEPTED: StrategyValidationResult = { valid: true, issues: [] };

const records = (enabled: boolean): PairRecord[] => [
  pairRecord(
    { name: 'BTC', ratio: 12, interval: '60', enabled, strategy: LEGACY },
    { id: 'pr_000000000000000000000010' },
  ),
  pairRecord(
    { name: 'SOL', ratio: 5, interval: '60', enabled, strategy: PLAIN },
    { id: 'pr_000000000000000000000011' },
  ),
];

describe('BotStrategiesPage — a strategy the bot refuses', () => {
  let page: BotStrategiesPage;
  let fake: FakePairsApi;
  let asked: string[];
  let reply: (strategy: IExchangeStrategy) => Observable<StrategyValidationResult>;

  beforeEach(() => {
    asked = [];
    reply = (strategy) => of(strategy === LEGACY ? REFUSED : ACCEPTED);
    fake = new FakePairsApi();

    TestBed.configureTestingModule({
      providers: [
        ...new FakeLibrary().providers,
        { provide: PairsApiService, useValue: fake },
        { provide: UserService, useValue: { getMe: () => of({}) } },
        {
          provide: BotService,
          useValue: {
            exitBehaviorLabels: () => ({}),
            // Le catalogue sert les deux stratégies : seul le verdict de validation peut accuser une paire ici.
            strategiesByExchange: () => ({ hyperliquid: [LEGACY, PLAIN] }),
            getExchangeFormMetadata: () => of({}),
            validateStrategy: (strategy: IExchangeStrategy) => {
              asked.push(strategy.name);
              return reply(strategy);
            },
          },
        },
        {
          provide: HyperliquidMarketService,
          // Le marché n'est pas en cause : le dex principal (`null` dans `perpDexs`, comme Hyperliquid le rend) porte
          // les deux paires, cotées.
          useValue: {
            getPerpDexs: () => of([null]),
            getPerpMeta: () =>
              of({
                universe: [
                  { name: 'BTC', szDecimals: 5, maxLeverage: 40 },
                  { name: 'SOL', szDecimals: 2, maxLeverage: 20 },
                ],
              }),
          },
        },
        { provide: AuthService, useValue: { isLoggedIn: () => true } },
      ],
    });

    page = TestBed.runInInjectionContext(() => new BotStrategiesPage());
  });

  async function load(enabled = true): Promise<void> {
    fake.records = records(enabled);
    page.onLoaded({
      user: {
        tradingSettings: { hyperliquid: { enabled: true, pairs: [] } },
      } as unknown as AccountProfile,
      pairs: records(enabled),
    });
    TestBed.tick();
    await vi.waitFor(() => {
      if (page['validations'].isLoading()) throw new Error('still validating');
    });
  }

  const pair = (name: string) => page.records().find((p) => p.name === name)!;

  it('flags the pair whose strategy the bot refuses, and only that one', async () => {
    await load();

    expect(page.notRunnable('hyperliquid', pair('BTC'))).toBe(true);
    expect(page.notRunnable('hyperliquid', pair('SOL'))).toBe(false);
  });

  it('says what the bot said', async () => {
    await load();

    const verdict = page.validationStatus('hyperliquid', pair('BTC'));
    expect(verdict.kind).toBe('refused');
    expect(verdict.kind === 'refused' && page.refusalSummary(verdict.issues)).toBe(
      MISSING_ANCHOR_MESSAGE,
    );
  });

  // Ne pas savoir n'est pas un défaut de la paire : un bot injoignable n'allume rien en rouge.
  it('flags nothing when the bot cannot be reached', async () => {
    reply = () => throwError(() => new Error('connection refused'));
    await load();

    expect(page.notRunnable('hyperliquid', pair('BTC'))).toBe(false);
    expect(page.validationStatus('hyperliquid', pair('BTC')).kind).toBe('unverified');
  });

  it('still judges the other pairs when one call fails', async () => {
    reply = (strategy) =>
      strategy === PLAIN ? throwError(() => new Error('timeout')) : of(REFUSED);
    await load();

    expect(page.notRunnable('hyperliquid', pair('BTC'))).toBe(true);
    expect(page.validationStatus('hyperliquid', pair('SOL')).kind).toBe('unverified');
  });

  // Le cas du 2026-11-14 était une paire activée, mais une paire désactivée l'est tout autant : le défaut se
  // révélerait à la réactivation.
  it('flags a disabled pair too', async () => {
    await load(false);

    expect(page.notRunnable('hyperliquid', pair('BTC'))).toBe(true);
  });

  it('does not ask the bot again when a pair is only switched on or off', async () => {
    await load();
    expect(asked).toEqual(['Tol Langit ATR v7 Pro', 'Tol Langit ATR v7 AI Enhanced']);

    await page.onPairToggle(pair('SOL'), false);
    TestBed.tick();

    // La paire a bien changé — version comprise —, sa stratégie non.
    expect(pair('SOL')).toMatchObject({ enabled: false, version: 2 });
    expect(asked).toHaveLength(2);
  });

  // Depuis l'étape 4d, les protections d'une paire s'éditent dans le builder, sur sa copie : la modale Protective
  // n'existe plus.
  it('opens the builder on the pair copy for a refusal of its protections', async () => {
    await load();
    const create = vi.spyOn(TestBed.inject(ModalController), 'create');

    page.fixPair('hyperliquid', pair('BTC'), new Event('click'));
    await vi.waitFor(() => expect(create).toHaveBeenCalled());

    const options = create.mock.calls[0][0] as {
      component: unknown;
      componentProps: { pairCopy: () => { pairName: string } };
    };
    expect(options.component).toBe(StrategyBuilderModalComponent);
    expect(options.componentProps.pairCopy().pairName).toBe('BTC');
  });

  it('opens the pair form for a refusal of its rules', async () => {
    reply = () =>
      of({
        valid: false,
        issues: [{ ...REFUSED.issues[0], path: 'strategy.long.signals.entry' }],
      });
    await load();
    const create = vi.spyOn(TestBed.inject(ModalController), 'create');

    page.fixPair('hyperliquid', pair('BTC'), new Event('click'));

    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({ component: TradingPairModalComponent }),
    );
  });
});
