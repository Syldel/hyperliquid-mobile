import { provideHttpClient } from '@angular/common/http';
import {
  HttpTestingController,
  provideHttpClientTesting,
  type TestRequest,
} from '@angular/common/http/testing';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { AuthService } from '@auth/auth.service';
import { HLOrderStatusData } from '@syldel/hl-shared-types';
import { of, Subject } from 'rxjs';
import { AccountActivityService } from './account-activity.service';
import { ConfigService } from './config.service';
import { HyperliquidCacheService } from './hyperliquid-cache.service';
import { HyperliquidInfoService } from './hyperliquid-info.service';
import { HyperliquidMarketService } from './hyperliquid-market.service';

/**
 * ============================================================================
 * LE DEX OÙ LIRE LES ORDRES DU COIN SÉLECTIONNÉ
 *
 * `selectCoin` règle `config.dex`, donc la lecture des ordres ouverts. Il découpait le nom sur `:` et
 * rendait `''` pour tout ce qui n'avait pas de préfixe — un nom douteux compris. Il lit maintenant
 * `openOrdersDexOf` (règle des types partagés) : le dex d'un perp, `''` pour un spot (« Spot open orders are
 * only included with the first perp dex », doc « Info endpoint », relue le 2026-10-19), et **aucun** pour un
 * nom que la règle ne sait pas classer — la sélection est alors refusée, bruyamment.
 * ============================================================================
 */
describe('HyperliquidCacheService — selecting a coin', () => {
  let service: HyperliquidCacheService;
  let consoleError: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    TestBed.configureTestingModule({
      providers: [
        {
          provide: HyperliquidInfoService,
          useValue: {
            getFrontendOpenOrders: () => of([]),
            getHistoricalOrders: () => of([]),
            getUserFillsByTime: () => of([]),
          },
        },
        // Ces tests portent sur le dex et sur les relectures, pas sur le nom de protocole d'une paire spot :
        // il a son bloc, plus bas, avec le vrai service.
        {
          provide: HyperliquidMarketService,
          useValue: { findProtocolName: (coin: string) => of(coin) },
        },
        { provide: AuthService, useValue: { currentAddress: signal('0xA') } },
      ],
    });
    service = TestBed.inject(HyperliquidCacheService);
  });

  afterEach(() => consoleError.mockRestore());

  describe.each([
    ['selectCoin', (coin: string) => service.selectCoin(coin)],
    ['selectCoinWithConfig', (coin: string) => service.selectCoinWithConfig(coin, {})],
  ])('%s', (_, select) => {
    it.each([
      ['BTC', ''],
      ['xyz:MU', 'xyz'],
      ['vntl:ROBOT', 'vntl'],
    ])('reads the dex of the perp %s: "%s"', (coin, dex) => {
      select(coin);

      expect(service.selectedCoin()).toBe(coin);
      expect(service.config().dex).toBe(dex);
    });

    // Un spot se lit avec le dex vide, qui est celui où l'exchange renvoie ses ordres : documenté.
    it.each(['@107', 'PURR/USDC', 'HYPE/USDC'])(
      'reads the main dex for the spot pair %s',
      (coin) => {
        service.config.update((c) => ({ ...c, dex: 'xyz' }));

        select(coin);

        expect(service.selectedCoin()).toBe(coin);
        expect(service.config().dex).toBe('');
      },
    );

    // Le doute n'est pas une réponse : un nom non classé n'est ni sélectionné ni lu sur le dex principal.
    it.each([':BTC', 'xyz:', '', '#10', '+10'])(
      'refuses "%s" loudly, and changes nothing',
      (coin) => {
        service.config.update((c) => ({ ...c, dex: 'xyz' }));

        select(coin);

        expect(service.selectedCoin()).toBeNull();
        expect(service.config().dex).toBe('xyz');
        expect(consoleError).toHaveBeenCalledWith(expect.stringContaining('not selected'));
      },
    );
  });

  // Où l'exchange renvoie les ordres d'un outcome n'a pas été mesuré : ni dex principal par défaut, ni deviné.
  it('calls an outcome market by its name when it refuses it', () => {
    service.selectCoin('#10');

    expect(consoleError).toHaveBeenCalledWith(
      expect.stringContaining('"#10" is an outcome market (HIP-4)'),
    );
  });

  it('keeps the lookback it was given along with the dex, in one write', () => {
    service.selectCoinWithConfig('xyz:MU', { fillsLookbackDays: 7 });

    expect(service.config()).toMatchObject({ dex: 'xyz', fillsLookbackDays: 7 });
  });
});

/**
 * ============================================================================
 * QUAND LES ORDRES DU CHART SONT RELUS, ET CE QUE L'ÉCRAN EN VOIT
 *
 * Trois défauts constatés le 2026-11-15, un bloc chacun : une écriture au compte ne relisait rien, un
 * changement de compte non plus (le chart de B portait les ordres de A), et une lecture en échec faisait
 * lever `value()` — un chart sans lignes, qui se lisait « aucun ordre ».
 *
 * Le double d'`HyperliquidInfoService` ne rend que des formes que le vrai rend : une liste, ou une
 * erreur HTTP.
 * ============================================================================
 */
describe('HyperliquidCacheService — reading the account', () => {
  const order = (oid: number, coin = 'BTC') =>
    ({
      order: { oid, coin },
      status: 'open',
      statusTimestamp: oid,
    }) as unknown as HLOrderStatusData;

  let address: ReturnType<typeof signal<string | null>>;
  let historical: Subject<HLOrderStatusData[]>[];
  let historicalCalls: (string | null)[];
  let openOrdersCalls: number;
  let service: HyperliquidCacheService;
  let activity: AccountActivityService;

  /** Laisse les effets et les chargeurs de ressources s'exécuter. */
  const settle = async () => {
    TestBed.tick();
    await new Promise((resolve) => setTimeout(resolve));
    TestBed.tick();
  };

  /** Répond au dernier appel d'historique en attente. */
  const answerHistorical = async (orders: HLOrderStatusData[]) => {
    const pending = historical.at(-1)!;
    pending.next(orders);
    pending.complete();
    await settle();
  };

  beforeEach(async () => {
    address = signal<string | null>('0xA');
    historical = [];
    historicalCalls = [];
    openOrdersCalls = 0;

    TestBed.configureTestingModule({
      providers: [
        {
          provide: HyperliquidInfoService,
          useValue: {
            getFrontendOpenOrders: () => {
              openOrdersCalls++;
              return of([]);
            },
            getHistoricalOrders: () => {
              // L'adresse lue au moment de l'appel, comme le vrai service.
              historicalCalls.push(address());
              const pending = new Subject<HLOrderStatusData[]>();
              historical.push(pending);
              return pending;
            },
            getUserFillsByTime: () => of([]),
          },
        },
        {
          provide: HyperliquidMarketService,
          useValue: { findProtocolName: (coin: string) => of(coin) },
        },
        { provide: AuthService, useValue: { currentAddress: address } },
      ],
    });
    service = TestBed.inject(HyperliquidCacheService);
    activity = TestBed.inject(AccountActivityService);
    service.selectCoin('BTC');
    await settle();
  });

  describe('a write to the account', () => {
    it('reads the orders again at once, without waiting for the minute', async () => {
      await answerHistorical([order(1)]);
      service.reloadAll(); // dans la minute : retenu
      await settle();
      expect(historical).toHaveLength(1);

      activity.record('modify');
      await settle();

      expect(historical).toHaveLength(2);
      await answerHistorical([order(2)]);
      expect(service.coinSnapshot()?.historicalOrders).toEqual([order(2)]);
    });

    it('reads every source again, not only the orders', async () => {
      const before = openOrdersCalls;

      activity.record('cancel');
      await settle();

      expect(openOrdersCalls).toBe(before + 1);
    });

    // Le cache se construit en lisant : sans écriture, rien d'autre ne part.
    it('reads once at construction, and not again without a write', () => {
      expect(historical).toHaveLength(1);
    });
  });

  describe('a reload', () => {
    // La valeur restait vide pendant le chargement quand un compteur changeait les paramètres : les
    // lignes d'ordres disparaissaient du chart à chaque relecture.
    it('keeps the orders on screen until the new ones arrive', async () => {
      await answerHistorical([order(1)]);

      service.reloadAll(true);
      await settle();

      expect(historical).toHaveLength(2);
      expect(service.coinSnapshot()?.historicalOrders).toEqual([order(1)]);
    });

    it('is held back within the minute unless forced', async () => {
      await answerHistorical([order(1)]);

      service.reloadAll();
      await settle();
      expect(historical).toHaveLength(1);

      service.reloadAll(true);
      await settle();
      expect(historical).toHaveLength(2);
    });
  });

  describe('switching account', () => {
    it('reads the orders of the new account, whatever the minute says', async () => {
      await answerHistorical([order(1)]);

      address.set('0xB');
      await settle();

      expect(historicalCalls).toEqual(['0xA', '0xB']);
    });

    // Pendant la lecture du compte B, rien du compte A ne reste à l'écran.
    it('never shows the orders of the previous account', async () => {
      await answerHistorical([order(1)]);

      address.set('0xB');
      await settle();

      expect(service.coinSnapshot()?.historicalOrders).toEqual([]);
    });

    it('reads nothing without an account', async () => {
      address.set(null);
      await settle();

      expect(historicalCalls).toEqual(['0xA']);
      expect(service.failures()).toEqual([]);
    });
  });

  describe('a failed read', () => {
    it('says which source failed, instead of throwing', async () => {
      historical.at(-1)!.error(new Error('HTTP 429'));
      await settle();

      expect(service.failures()).toEqual(['historicalOrders']);
      // `value()` lève sur une ressource en erreur : le snapshot, lui, reste lisible.
      expect(service.coinSnapshot()?.historicalOrders).toEqual([]);
    });

    // Une liste vide est une réponse : elle ne se signale pas comme une panne.
    it('does not report an empty answer as a failure', async () => {
      await answerHistorical([]);

      expect(service.failures()).toEqual([]);
    });

    it('stops reporting the failure once a reload succeeds', async () => {
      historical.at(-1)!.error(new Error('HTTP 429'));
      await settle();

      service.reloadAll(true);
      await settle();
      await answerHistorical([order(3)]);

      expect(service.failures()).toEqual([]);
      expect(service.coinSnapshot()?.historicalOrders).toEqual([order(3)]);
    });
  });
});

/**
 * ============================================================================
 * SOUS QUEL NOM SE CHERCHENT LES ORDRES D'UNE PAIRE
 *
 * L'exchange ne nomme une paire spot que par son nom de protocole. Mesuré le 2026-12-22 sur des comptes
 * publics : `frontendOpenOrders`, `historicalOrders` et `userFills` rendent `@107`, jamais `HYPE/USDC`, le nom
 * que l'app affiche et que la watchlist range. Les deux se comparaient tels quels : ouvert depuis la
 * watchlist, le chart d'une paire spot n'avait ni ordre ni exécution, et ne le disait pas.
 *
 * Seul le réseau est remplacé. Les réponses ont la forme de celles mesurées ce jour-là, identifiants changés.
 * ============================================================================
 */
describe('HyperliquidCacheService — the name an order is looked up by', () => {
  /** `spotMeta`, réduit aux paires citées : index et jetons mesurés. */
  const SPOT_META = {
    tokens: [
      { index: 0, name: 'USDC', szDecimals: 8 },
      { index: 1, name: 'PURR', szDecimals: 0 },
      { index: 150, name: 'HYPE', szDecimals: 2 },
    ],
    universe: [
      { name: 'PURR/USDC', tokens: [1, 0], index: 0, isCanonical: true },
      { name: '@107', tokens: [150, 0], index: 107, isCanonical: false },
    ],
  };

  /** Le perp `HYPE` et la paire spot `HYPE/USDC` sont deux marchés : leurs ordres ne se mêlent pas. */
  const COINS = ['BTC', 'HYPE', 'kPEPE', 'xyz:BRENTOIL', 'PURR/USDC', '@107'];

  const limitOrder = (coin: string) => ({
    coin,
    side: 'A',
    limitPx: '68.504',
    sz: '24.53',
    oid: 1,
    timestamp: 1797975634085,
    triggerCondition: 'N/A',
    isTrigger: false,
    triggerPx: '0.0',
    children: [],
    isPositionTpsl: false,
    reduceOnly: false,
    orderType: 'Limit',
    origSz: '24.53',
    tif: 'Alo',
    cloid: null,
  });
  const ANSWERS: Record<string, unknown> = {
    frontendOpenOrders: COINS.map(limitOrder),
    historicalOrders: COINS.map((coin) => ({
      order: limitOrder(coin),
      status: 'canceled',
      statusTimestamp: 1797975695095,
    })),
    userFillsByTime: COINS.map((coin) => ({
      coin,
      px: '68.519',
      sz: '1.92',
      side: 'A',
      time: 1797975631011,
      startPosition: '387.86487437',
      dir: 'Sell',
      closedPnl: '0.20091717',
      hash: '0x0',
      oid: 2,
      crossed: false,
      fee: '-0.00005759',
      tid: 3,
      feeToken: 'HYPE',
      twapId: null,
    })),
  };

  let http: HttpTestingController;
  let service: HyperliquidCacheService;
  let consoleError: ReturnType<typeof vi.spyOn>;
  /** Le type de chaque requête partie, dans l'ordre. */
  let asked: string[];

  const settle = async () => {
    TestBed.tick();
    await new Promise((resolve) => setTimeout(resolve));
    TestBed.tick();
  };

  /** Répond aux lectures du compte ; rend celles de `spotMeta`, laissées en attente. */
  const answerAccount = async (): Promise<TestRequest[]> => {
    await settle();
    const requests = http.match(() => true);
    asked.push(...requests.map(({ request }) => request.body.type));
    const names = requests.filter(({ request }) => request.body.type === 'spotMeta');
    for (const request of requests) {
      if (!names.includes(request)) request.flush(ANSWERS[request.request.body.type] as object[]);
    }
    await settle();
    return names;
  };

  /** Les noms de marché que porte chaque liste du snapshot. */
  const shown = () => {
    const snapshot = service.coinSnapshot();
    return {
      openOrders: snapshot?.openOrders.map((o) => o.coin),
      historicalOrders: snapshot?.historicalOrders.map((o) => o.order.coin),
      fills: snapshot?.fills.map((f) => f.coin),
    };
  };
  const everySource = (coins: string[]) => ({
    openOrders: coins,
    historicalOrders: coins,
    fills: coins,
  });

  beforeEach(() => {
    consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    asked = [];
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: ConfigService, useValue: { hyperliquidPublicUrl: 'http://hl.test' } },
        { provide: AuthService, useValue: { currentAddress: signal('0xA') } },
      ],
    });
    http = TestBed.inject(HttpTestingController);
    service = TestBed.inject(HyperliquidCacheService);
  });

  afterEach(() => {
    consoleError.mockRestore();
    http.verify();
  });

  it.each([
    ['HYPE/USDC', '@107'],
    ['@107', '@107'],
    ['PURR/USDC', 'PURR/USDC'],
  ])('shows the orders and fills of the spot pair %s', async (coin, protocolName) => {
    service.selectCoin(coin);
    const [names] = await answerAccount();
    names.flush(SPOT_META);
    await settle();

    expect(shown()).toEqual(everySource([protocolName]));
    expect(service.failures()).toEqual([]);
  });

  // Un perp porte partout le même nom : ni attente, ni requête de plus.
  it.each(['BTC', 'HYPE', 'kPEPE', 'xyz:BRENTOIL'])(
    'shows those of the perp %s under its own name, without asking for it',
    async (coin) => {
      service.selectCoin(coin);
      await answerAccount();

      expect(shown()).toEqual(everySource([coin]));
      expect(asked.sort()).toEqual(['frontendOpenOrders', 'historicalOrders', 'userFillsByTime']);
    },
  );

  // Aucun marché ne diffère d'un autre par la seule casse aujourd'hui (590 perps lus le 2026-12-22) : le jour où
  // il y en aura un, ses ordres ne doivent pas se dessiner sur le chart de l'autre.
  it('takes two names that differ only in case for two markets', async () => {
    service.selectCoin('KPEPE');
    await answerAccount();

    expect(shown()).toEqual(everySource([]));
  });

  // Le nom de la paire quittée ne sert pas à la suivante, même le temps de lire le sien.
  it('never shows the orders of the pair that was left', async () => {
    service.selectCoin('HYPE/USDC');
    const [names] = await answerAccount();
    names.flush(SPOT_META);
    await settle();

    service.selectCoin('PURR/USDC');
    expect(shown()).toEqual(everySource(['PURR/USDC']));
    await settle();
    expect(shown()).toEqual(everySource(['PURR/USDC']));
  });

  describe('when the name cannot be read', () => {
    const failToRead = async (coin: string) => {
      service.selectCoin(coin);
      const [names] = await answerAccount();
      names.flush('rate limited', { status: 429, statusText: 'Too Many Requests' });
      await settle();
    };

    // Des listes vides se liraient « aucun ordre » : la panne doit se dire.
    it('says so, instead of passing for a pair without orders', async () => {
      await failToRead('HYPE/USDC');

      expect(shown()).toEqual(everySource([]));
      expect(service.failures()).toEqual(['protocolName']);
    });

    it('does not ask again by itself, and shows the orders once a reload has read it', async () => {
      await failToRead('HYPE/USDC');
      service.reloadAll(); // dans la minute : retenu
      await settle();
      http.expectNone(() => true);

      service.reloadAll(true);
      const [names] = await answerAccount();
      names.flush(SPOT_META);
      await settle();

      expect(service.failures()).toEqual([]);
      expect(shown()).toEqual(everySource(['@107']));
    });

    // Sous ce nom, l'exchange répond déjà : la panne ne retire pas ce qui se lit sans elle.
    it('keeps the orders of a pair opened under its protocol name', async () => {
      await failToRead('@107');

      expect(shown()).toEqual(everySource(['@107']));
    });
  });

  // La liste des paires est lue, mais celle-ci n'y est pas : aucun ordre ne lui correspondra jamais.
  it('says so when the exchange lists no such spot pair', async () => {
    service.selectCoin('GONE/USDC');
    const [names] = await answerAccount();
    names.flush(SPOT_META);
    await settle();

    expect(service.failures()).toEqual(['protocolName']);
    expect(consoleError).toHaveBeenCalledWith(expect.stringContaining('"GONE/USDC"'));
  });
});
