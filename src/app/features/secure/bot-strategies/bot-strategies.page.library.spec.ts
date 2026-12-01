import { TestBed } from '@angular/core/testing';
import { AuthService } from '@auth/auth.service';
import { AlertController, ToastController } from '@ionic/angular/standalone';
import { BotService } from '@services/bot.service';
import { HyperliquidMarketService } from '@services/hyperliquid-market.service';
import { PairsApiService } from '@services/pairs-api.service';
import { UserService } from '@services/user.service';
import { FakeLibrary } from '@shared/testing/fake-library';
import { FakePairsApi, pairRecord } from '@shared/testing/fake-pairs-api';
import type {
  IExchangePair,
  LogicalGroup,
  PairProvenance,
  ProtectiveOrderEntry,
  StrategyMeta,
  StrategyValidationResult,
} from '@syldel/trading-shared-types';
import { firstValueFrom, of, throwError, type Observable } from 'rxjs';
import type { StrategyDocument } from '../strategies/models/strategy-document.model';
import { BotStrategiesPage } from './bot-strategies.page';

/**
 * La bibliothèque vue depuis Bot Strategies (étape 5c2) : la ligne de provenance d'une carte, le
 * geste « Apply » d'une version plus récente, et « Save to library » depuis une paire.
 *
 * Ce qui est gardé : rien ne change une paire sans le geste et sans le verdict du bot ; un document
 * absent n'est déclaré disparu qu'après un passage de synchronisation ; une paire n'est liée qu'à
 * une version que le compte range.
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

const WIDER_STOP: ProtectiveOrderEntry = { ...STOP, distance: { unit: 'ATR', value: 3 } };

// Les branches que le bot déclare pour `advanced-rules`, réduites au côté long.
const ADVANCED_RULES = {
  name: 'Advanced Logical Rules',
  shortname: 'advanced-rules',
  parameters: [
    { id: 'long.entry', label: 'Long Entry Rules', type: 'rule-builder', defaultValue: null },
  ],
} as StrategyMeta;

const ORACLE_FLOW: StrategyMeta = {
  name: 'Oracle Flow Reversion',
  shortname: 'oracle-flow-reversion',
};

/** Le document de la bibliothèque, à la version 3 du compte. */
const V3: StrategyDocument = {
  id: 'st_3f6c2a9e',
  name: 'Basic HMA 9X21',
  block: {
    exitBehavior: 'STRATEGY_SIGNAL',
    long: { signals: { enabled: true, entry: ABOVE_100 }, protective: [STOP] },
  },
  createdAt: 1,
  updatedAt: 1,
  schemaVersion: 2,
};

/** La version 5 du même document : un stop plus large. */
const V5: StrategyDocument = {
  ...V3,
  block: {
    exitBehavior: 'STRATEGY_SIGNAL',
    long: { signals: { enabled: true, entry: ABOVE_100 }, protective: [WIDER_STOP] },
  },
  updatedAt: 5,
};

const PROVENANCE: PairProvenance = { strategyId: V3.id, version: 3, name: V3.name };

/** La paire telle que la modale l'a écrite en appliquant la version 3. */
const LINKED: IExchangePair & { provenance: PairProvenance } = {
  name: 'xyz:BRENTOIL',
  ratio: 5,
  interval: '240',
  enabled: true,
  strategy: {
    name: 'Advanced Logical Rules',
    shortname: 'advanced-rules',
    exitBehavior: 'STRATEGY_SIGNAL',
    long: { signals: { enabled: true, entry: ABOVE_100 }, protective: [STOP] },
  },
  provenance: PROVENANCE,
};

const CODED: IExchangePair = {
  name: 'ETH',
  ratio: 5,
  interval: '60',
  enabled: false,
  strategy: {
    name: 'Oracle Flow Reversion',
    shortname: 'oracle-flow-reversion',
    exitBehavior: 'NEVER',
    long: { protective: [STOP] },
  },
};

const LINKED_ID = 'pr_00000000000000000000000a';
const CODED_ID = 'pr_00000000000000000000000b';

describe('BotStrategiesPage — the library, from a pair', () => {
  let page: BotStrategiesPage;
  let fake: FakePairsApi;
  let library: FakeLibrary;
  let alerts: { options: Record<string, unknown>; role: string; values?: unknown }[];
  let answers: { role: string; values?: unknown }[];
  let toasts: string[];
  let verdict: () => Observable<StrategyValidationResult>;
  let judged: unknown[];

  async function mount(): Promise<void> {
    TestBed.configureTestingModule({
      providers: [
        ...library.providers,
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
            exitBehaviorLabels: () => ({ STRATEGY_SIGNAL: 'Pure Strategy Signal' }),
            strategiesByExchange: () => ({ hyperliquid: [ORACLE_FLOW, ADVANCED_RULES] }),
            getExchangeFormMetadata: () => of({}),
            validateStrategy: (strategy: unknown) => {
              judged.push(strategy);
              return verdict();
            },
          },
        },
        {
          provide: HyperliquidMarketService,
          useValue: { getPerpDexs: () => of([]), getPerpMeta: () => of({ universe: [] }) },
        },
        { provide: AuthService, useValue: { isLoggedIn: () => true } },
      ],
    });

    (TestBed.inject(AlertController) as unknown as { create: unknown }).create = async (
      options: Record<string, unknown>,
    ) => {
      const answer = answers.shift() ?? { role: 'cancel' };
      alerts.push({ options, ...answer });
      return {
        present: async () => {},
        onDidDismiss: async () => ({ role: answer.role, data: { values: answer.values } }),
      };
    };
    toasts = (TestBed.inject(ToastController) as unknown as { messages: string[] }).messages;

    page = TestBed.runInInjectionContext(() => new BotStrategiesPage());
    page.onLoaded(await firstValueFrom(page.fetchFn()));
    // Le passage de synchronisation que lance l'entrée sur la page.
    await new Promise((resolve) => setTimeout(resolve));
  }

  beforeEach(() => {
    fake = new FakePairsApi([
      pairRecord(LINKED, { id: LINKED_ID, version: 7 }),
      pairRecord(CODED, { id: CODED_ID }),
    ]);
    library = new FakeLibrary();
    library.onSync = FakeLibrary.storesEverything;
    alerts = [];
    answers = [];
    judged = [];
    verdict = () => of({ valid: true, issues: [] });
  });

  const record = (id: string) => page.records().find((pair) => pair.id === id)!;
  /**
   * Le bot a-t-il jugé la stratégie de la version 5 ? La page fait aussi juger chaque paire à son
   * chargement (`validations`) : compter les appels mélangerait les deux.
   */
  const judgedV5 = () =>
    judged.some(
      (strategy) =>
        JSON.stringify((strategy as { long?: unknown }).long) === JSON.stringify(V5.block.long),
    );
  const status = (id: string) => page.provenanceStatus(record(id));
  const click = () => new MouseEvent('click');

  describe('on entering the page', () => {
    it('syncs the library after reading the pairs', async () => {
      library.stored(V3, 3);
      await mount();

      expect(library.syncs).toBe(1);
      expect(page.libraryVerified()).toBe(true);
      expect(page.provenanceLine(status(LINKED_ID))).toBe('From “Basic HMA 9X21” v3');
    });

    // Sans passage abouti, un document absent n'est pas déclaré disparu : un autre appareil a pu
    // le créer et y lier la paire depuis le dernier.
    it('does not declare a document gone when the sync fails', async () => {
      library.onSync = (fake) => fake.phase.set({ kind: 'failed', message: 'offline' });
      await mount();

      expect(page.libraryVerified()).toBe(false);
      expect(status(LINKED_ID).kind).toBe('unverified');
    });

    it('says a document is gone once a sync has confirmed it', async () => {
      await mount();

      expect(page.provenanceLine(status(LINKED_ID))).toBe(
        'From “Basic HMA 9X21” v3 · no longer in your library',
      );
    });
  });

  describe('applying a newer version', () => {
    beforeEach(() => {
      library.stored(V5, 5);
    });

    it('offers the newer version of the account on the card', async () => {
      await mount();

      expect(page.provenanceLine(status(LINKED_ID))).toBe(
        'From “Basic HMA 9X21” v3 · v5 available',
      );
    });

    // Le geste : ce qui change, le verdict du bot, l'écriture à la version lue de la paire.
    it('says what changes, asks the bot, then writes the version and the link', async () => {
      await mount();
      answers.push({ role: 'confirm' });

      await page.applyLibraryVersion(record(LINKED_ID), click());

      const message = alerts[0].options['message'] as string;
      expect(alerts[0].options['header']).toBe('Apply “Basic HMA 9X21” v5?');
      expect(message).toContain('Long: protections change.');
      expect(message).toContain(
        'xyz:BRENTOIL is enabled: the bot runs this version from its next pass.',
      );
      expect(judgedV5()).toBe(true);
      expect(fake.writes.at(-1)).toMatchObject({
        method: 'PUT',
        id: LINKED_ID,
        body: { expectedVersion: 7 },
      });
      expect(record(LINKED_ID).strategy?.long?.protective).toEqual([WIDER_STOP]);
      expect(record(LINKED_ID).provenance).toEqual({ ...PROVENANCE, version: 5 });
      expect(status(LINKED_ID).kind).toBe('current');
    });

    it('writes nothing when the change is not confirmed', async () => {
      await mount();
      answers.push({ role: 'cancel' });

      await page.applyLibraryVersion(record(LINKED_ID), click());

      expect(judgedV5()).toBe(false);
      expect(fake.writes).toHaveLength(0);
    });

    // Le bot fait autorité : la bibliothèque accepte les brouillons.
    it('writes nothing when the bot refuses the version, and says why', async () => {
      await mount();
      answers.push({ role: 'confirm' }, { role: 'cancel' });
      verdict = () =>
        of({
          valid: false,
          issues: [{ code: 'NOTHING_CAN_ACT', path: 'strategy', message: 'Nothing can act.' }],
        } as unknown as StrategyValidationResult);

      await page.applyLibraryVersion(record(LINKED_ID), click());

      expect(alerts[1].options['message']).toBe('Nothing can act. xyz:BRENTOIL is unchanged.');
      expect(fake.writes).toHaveLength(0);
      expect(record(LINKED_ID).provenance).toEqual(PROVENANCE);
    });

    // Comme la modale de paire : un bot injoignable ne bloque pas, mais c'est dit.
    it('writes when the bot cannot be reached, and says so', async () => {
      await mount();
      answers.push({ role: 'confirm' });
      verdict = () => throwError(() => new Error('offline'));

      await page.applyLibraryVersion(record(LINKED_ID), click());

      expect(toasts.some((message) => message.includes('could not be reached'))).toBe(true);
      expect(record(LINKED_ID).provenance).toEqual({ ...PROVENANCE, version: 5 });
    });

    it('offers nothing to apply when the library holds the version of the pair', async () => {
      library.stored(V3, 3);
      await mount();

      await page.applyLibraryVersion(record(LINKED_ID), click());

      expect(alerts).toHaveLength(0);
    });
  });

  describe('saving a pair to the library', () => {
    it('stores the copy of the pair in the library, then links the pair to it', async () => {
      const unlinked = pairRecord({ ...LINKED, provenance: undefined }, { id: LINKED_ID });
      delete unlinked.provenance;
      fake.records = [unlinked];
      await mount();
      answers.push({ role: 'confirm', values: { name: '  BRENTOIL breakout  ' } });

      await page.saveToLibrary('hyperliquid', record(LINKED_ID));

      const stored = library.state().entries[0];
      expect(stored).toMatchObject({ base: 1, pending: 'none' });
      expect(stored.document.name).toBe('BRENTOIL breakout');
      expect(stored.document.block).toEqual({
        exitBehavior: 'STRATEGY_SIGNAL',
        long: LINKED.strategy!.long,
      });
      expect(record(LINKED_ID).provenance).toEqual({
        strategyId: stored.document.id,
        version: 1,
        name: 'BRENTOIL breakout',
      });
      expect(status(LINKED_ID).kind).toBe('current');
    });

    // Seule une version que le compte range se nomme : un document resté ici ne lie rien.
    it('keeps the document on this device and the pair unlinked when the sync fails, and says so', async () => {
      await mount();
      library.onSync = (fake) => fake.phase.set({ kind: 'failed', message: 'offline' });
      answers.push({ role: 'confirm', values: { name: 'Kept here' } });

      await page.saveToLibrary('hyperliquid', record(LINKED_ID));

      expect(library.state().entries.at(-1)).toMatchObject({ base: 0, pending: 'write' });
      expect(record(LINKED_ID).provenance).toEqual(PROVENANCE);
      expect(fake.writes).toHaveLength(0);
      expect(toasts.at(-1)).toBe(
        '“Kept here” is in your library on this device, not on your account yet: ' +
          'xyz:BRENTOIL is not linked to it.',
      );
    });

    it('refuses a coded strategy: the library holds rule strategies', async () => {
      await mount();

      await page.saveToLibrary('hyperliquid', record(CODED_ID));

      expect(alerts).toHaveLength(0);
      expect(library.state().entries).toEqual([]);
      expect(toasts.at(-1)).toBe(
        '“Oracle Flow Reversion” is coded in the bot: the library holds rule strategies only.',
      );
    });

    it('saves nothing without a name', async () => {
      await mount();
      answers.push({ role: 'confirm', values: { name: '   ' } });

      await page.saveToLibrary('hyperliquid', record(LINKED_ID));

      expect(library.state().entries).toEqual([]);
    });
  });

  // Chaque geste de la page renvoie la paire entière ; le compte retire une provenance absente.
  it('keeps the link when the pair is switched off from its card', async () => {
    library.stored(V3, 3);
    await mount();

    await page.onPairToggle(record(LINKED_ID), false);

    expect(record(LINKED_ID).enabled).toBe(false);
    expect(record(LINKED_ID).provenance).toEqual(PROVENANCE);
  });
});
