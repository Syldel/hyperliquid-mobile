import { HttpErrorResponse } from '@angular/common/http';
import { UserService } from '@services/user.service';
import { BotService } from '@services/bot.service';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { toastElementStub } from '@shared/testing/ionic-stubs';
import { ModalController, ToastController } from '@ionic/angular/standalone';
import type { HLFrontendOpenOrder } from '@syldel/hl-shared-types';
import { Subject, firstValueFrom, of, throwError } from 'rxjs';
import { MarketMetaError, readPerpMarketMeta, type MarketMeta } from '@utils/market-meta.util';
import { AvailableCapitalService } from '@services/available-capital.service';
import { HyperliquidGatewayService } from '@services/hyperliquid-gateway.service';
import { HyperliquidInfoService } from '@services/hyperliquid-info.service';
import { HyperliquidMarketService } from '@services/hyperliquid-market.service';
import { PRICE_CHECK_UNSUPPORTED } from './active-asset.util';
import { OrderFormComponent } from './order-form.component';

/**
 * ============================================================================
 * Le câblage du formulaire : ce que les effets font des signaux.
 *
 * La décision pure (`limitFromTrigger`, `isLimitOnWrongSide`) est testée dans
 * `order-limit.util.spec.ts`. Ce qui ne l'était pas, c'est ce que le composant en
 * fait : quand il recalcule le prix limite, quand il y renonce parce que
 * l'utilisateur l'a saisi, quand il vide un champ. Ces enchaînements n'avaient été
 * mesurés que dans le navigateur (docs/roadmap.md) ; cassés, ils réécrivent ou
 * conservent un prix sans que rien le dise.
 *
 * Le gabarit est vidé : il n'est pas ce qui est testé, et il appellerait le réseau
 * (`RefreshableLayout` charge le marché). Les services sont des doubles qui ne
 * rendent que ce que les vrais rendent : la forme de `getPerpMeta` est celle que le
 * composant lit (`universe[].name / szDecimals / maxLeverage`).
 * ============================================================================
 */
describe('OrderFormComponent — price wiring', () => {
  let fixture: ComponentFixture<OrderFormComponent>;
  let form: OrderFormComponent;

  // BTC à 5 décimales de taille : un prix perp arrondi à 5 chiffres significatifs.
  const BTC_META = { universe: [{ name: 'BTC', szDecimals: 5, maxLeverage: 40 }] };

  /**
   * Ce que rend le vrai `getMarketMeta` pour un perp : la lecture EXACTE de `market-meta.util`, ou son
   * erreur typée. Le double ne rend que ce que le vrai rendrait ; un test peut le remplacer pour
   * simuler une méta qui tarde ou qui échoue.
   */
  let metaFor: (coin: string) => import('rxjs').Observable<MarketMeta>;

  const marketDouble = {
    getMarketMeta: (coin: string) => metaFor(coin),
    getPerpMeta: () => of(BTC_META),
    getSpotMeta: () => of({ tokens: [] }),
    resolveCoin: (name: string) => of(name),
  };
  const infoDouble = {
    getClearinghouseState: () => of({ assetPositions: [] }),
    getActiveAssetData: vi.fn(() => of(null)),
  };
  // Le vrai rend un `Observable` de capital ; `unavailable` est la forme que le formulaire sait lire.
  const capitalDouble = {
    invalidate: () => {},
    getAvailableCapital: () => of({ status: 'unavailable' }),
  };

  /** Les effets du composant tournent avec la détection de changement, et s'enchaînent. */
  function settle(): void {
    fixture.detectChanges();
    fixture.detectChanges();
  }

  beforeEach(() => {
    infoDouble.getActiveAssetData.mockClear();
    metaFor = (coin) => {
      try {
        return of(readPerpMarketMeta(BTC_META as never, coin));
      } catch (error) {
        return throwError(() => error);
      }
    };
  });

  function create(setup?: (component: OrderFormComponent) => void): void {
    TestBed.configureTestingModule({
      providers: [
        { provide: ModalController, useValue: { dismiss: () => Promise.resolve(true) } },
        {
          provide: ToastController,
          useValue: { create: () => Promise.resolve(toastElementStub()) },
        },
        { provide: HyperliquidGatewayService, useValue: {} },
        // Le profil et le méta du bot : aucune paire gérée, l'avertissement du bot se tait.
        { provide: UserService, useValue: { getMe: () => of({ tradingSettings: {} }) } },
        {
          provide: BotService,
          useValue: { passSchedules: () => null, getExchangeFormMetadata: () => of({}) },
        },
        { provide: HyperliquidMarketService, useValue: marketDouble },
        { provide: HyperliquidInfoService, useValue: infoDouble },
        { provide: AvailableCapitalService, useValue: capitalDouble },
      ],
    });
    TestBed.overrideComponent(OrderFormComponent, {
      set: { imports: [], template: '', templateUrl: undefined, styleUrls: [] },
    });
    fixture = TestBed.createComponent(OrderFormComponent);
    form = fixture.componentInstance;
    setup?.(form);
    settle();
  }

  /** Un ordre de création passé en mode déclencheur, vente (le sens bascule avec le type). */
  function startSellStop(): void {
    create((component) => (component.defaultCoin = 'BTC'));
    form.orderKind.set('trigger');
    settle();
    form.isMarket.set(false);
    form.triggerPx.set('81000');
    settle();
  }

  describe('creating a trigger order', () => {
    it('derives the limit from the trigger, 5 % under it for a Stop Loss sell', () => {
      startSellStop();

      expect(form.isBuy()).toBe(false);
      expect(form.limitPx()).toBe('76950');
    });

    it('follows the trigger while the limit has not been typed', () => {
      startSellStop();

      form.triggerPx.set('82000');
      settle();

      expect(form.limitPx()).toBe('77900');
    });

    it('clears both price fields when going back to a limit order: the trigger price means nothing to it', () => {
      startSellStop();
      expect(form.limitPx()).toBe('76950');

      form.orderKind.set('limit');
      settle();

      expect(form.limitPx()).toBe('');
      expect(form.triggerPx()).toBe('');
    });
  });

  describe('a limit typed by hand', () => {
    beforeEach(() => {
      startSellStop();
      form.onLimitInput('75000');
      settle();
    });

    it('is not rewritten when the trigger changes', () => {
      form.triggerPx.set('82000');
      settle();

      expect(form.limitPx()).toBe('75000');
    });

    it('is not rewritten when Stop Loss becomes Take Profit', () => {
      form.tpsl.set('tp');
      settle();

      expect(form.limitPx()).toBe('75000');
    });

    it('gives the hand back to the derived price when the field is emptied', () => {
      form.onLimitInput('');
      settle();
      form.triggerPx.set('82000');
      settle();

      expect(form.limitPx()).toBe('77900');
    });

    it('is replaced by the slippage bound when the trigger becomes a market trigger', () => {
      form.isMarket.set(true);
      settle();

      expect(form.limitEdited()).toBe(false);
      // 10 % under 81000: the exchange's bound (72900, raised one tick for a sell), not the typed price.
      expect(form.limitPx()).toBe('72901');
    });

    it('is flagged, and blocks placing, when a direction change leaves it on the wrong side of the trigger', () => {
      form.sz.set('0.001');
      settle();
      expect(form.isLimitSideInvalid()).toBe(false);

      // Vente à 75000 sous un déclencheur à 81000 : valable. Passée en achat, la même
      // saisie est sous le déclencheur — un ordre qui se déclenche sans pouvoir se remplir.
      form.isBuy.set(true);
      settle();

      expect(form.limitPx()).toBe('75000');
      expect(form.isLimitSideInvalid()).toBe(true);
      expect(form.isFormInvalid()).toBe(true);
    });
  });

  describe('the warning for a stop loss limit that is too tight', () => {
    // Mesuré le 2026-10-18 (ETH) : un Stop Limit au limite égal au déclencheur est resté au carnet
    // 826 secondes, la position ouverte et sans protection. Le formulaire le DIT, il ne le bloque pas.
    it('says nothing for the default limit, 5 % from the trigger', () => {
      startSellStop();

      expect(form.limitPx()).toBe('76950');
      expect(form.stopLimitWarning()).toBeNull();
    });

    it('warns when the limit typed is equal to the trigger, and says how far it is', () => {
      startSellStop();
      form.onLimitInput('81000');
      settle();

      expect(form.stopLimitWarning()).toBe(
        'Limit is only 0.00% from the trigger: this stop may trigger without filling and leave the position open.',
      );
    });

    it('does not block placing: the case is legitimate to test', () => {
      startSellStop();
      form.sz.set('0.001');
      form.onLimitInput('81000');
      settle();

      expect(form.stopLimitWarning()).not.toBeNull();
      expect(form.isFormInvalid()).toBe(false);
    });

    it('says nothing for a take profit, a market trigger or a limit order', () => {
      startSellStop();
      form.onLimitInput('81000');
      form.tpsl.set('tp');
      settle();
      expect(form.stopLimitWarning()).toBeNull();

      form.tpsl.set('sl');
      form.isMarket.set(true);
      settle();
      expect(form.stopLimitWarning()).toBeNull();
    });

    it('leaves a limit on the wrong side to the existing block, not to this warning', () => {
      startSellStop();
      form.onLimitInput('82000'); // un stop vendeur dont le limite est AU-DESSUS du déclencheur
      settle();

      expect(form.isLimitSideInvalid()).toBe(true);
      expect(form.stopLimitWarning()).toBeNull();
    });
  });

  it('never rewrites the trigger when the direction changes: the limit follows it, not the reverse', () => {
    startSellStop();

    form.isBuy.set(true);
    settle();

    expect(form.triggerPx()).toBe('81000');
  });

  it('starts over from the new asset: nothing typed for the previous one survives', () => {
    startSellStop();
    form.onLimitInput('75000');
    settle();

    form.selectedCoin.set('ETH');
    settle();

    expect(form.limitPx()).toBe('');
    expect(form.triggerPx()).toBe('');
    expect(form.limitEdited()).toBe(false);
  });

  describe('modifying an existing trigger order', () => {
    // Un ordre de forme devinée : ce que le composant en lit est `coin`, `side`, `limitPx`,
    // `triggerPx`, `orderType`, `isTrigger`, `sz`, `reduceOnly`. La sémantique réelle de
    // `limitPx` pour un Stop Limit n'a pas été lue sur un ordre réel (roadmap, « À éprouver
    // en réel », point 3).
    const existing = {
      oid: 1,
      coin: 'BTC',
      side: 'A',
      limitPx: '80000',
      sz: '0.001',
      reduceOnly: true,
      isTrigger: true,
      triggerPx: '81000',
      orderType: 'Stop Limit',
    } as unknown as HLFrontendOpenOrder;

    beforeEach(() => create((component) => (component.existingOrder = existing)));

    it('shows the order as it is: its own limit, not one derived from its trigger', () => {
      expect(form.isModify()).toBe(true);
      expect(form.limitPx()).toBe('80000');
    });

    it('follows a changed trigger, and gives the order its own limit back when the trigger returns', () => {
      form.triggerPx.set('82000');
      settle();
      expect(form.limitPx()).toBe('77900');

      form.triggerPx.set('81000');
      settle();
      expect(form.limitPx()).toBe('80000');
    });
  });

  describe('an existing native trailing stop', () => {
    // Recopié de `frontendOpenOrders` le 2026-11-16 (ETH ; `nest-trading-bot/docs/hyperliquid/live-check.md`),
    // `coin` changé pour la méta de ces tests. « Stop » et « Market » dans le nom : le formulaire le
    // lisait comme un Stop Market, et `submit()` envoyait un `modify` vers un stop ordinaire.
    const trailing = {
      coin: 'BTC',
      side: 'A',
      limitPx: '1481.0',
      sz: '0.0065',
      oid: 607485054558,
      timestamp: 1794866197053,
      triggerCondition: 'Activation immediate, retracement 10%, best 1828.3',
      isTrigger: true,
      triggerPx: '1645.47',
      isPositionTpsl: false,
      reduceOnly: true,
      orderType: 'Trailing Stop Market',
      origSz: '0.0065',
      tif: null,
      cloid: null,
    } as HLFrontendOpenOrder;

    beforeEach(() => create((component) => (component.existingOrder = trailing)));

    it('refuses submit() without calling the gateway, and says why', () => {
      const modifyOrder = vi.fn();
      (form as unknown as { hlGateway: { modifyOrder: unknown } }).hlGateway.modifyOrder =
        modifyOrder;

      form.submit();

      expect(modifyOrder).not.toHaveBeenCalled();
      expect(form.error()).toContain('A trailing stop cannot be edited here');
    });
  });

  /**
   * LA GRILLE DU MARCHÉ : LA SIENNE, OU L'ENVOI EST BLOQUÉ.
   *
   * Le formulaire cherchait `szDecimals` et le levier par sous-chaîne : 38 perps recevaient les données
   * d'un autre (mesuré le 2026-10-19), et `roundSize` / `roundPrice` ARRONDISSENT sur cette grille — une
   * taille saisie à 12,5 partait à 13 sur MAVIA, une limite à 0,52345 partait à 0,52 sur ETHFI. Un échec
   * de lecture ne disait rien : `szDecimals` gardait le défaut 3 ou la valeur de l'actif précédent.
   */
  /**
   * « Spot » se décide par `hlMarketKind` : le formulaire le décidait par `includes('/') || includes('-')`.
   * Cela change les libellés (Buy/Sell), l'arrondi du prix et le `isSpotAsset` de l'ordre protecteur.
   */
  describe('the spot predicate', () => {
    it.each([
      ['PURR/USDC', true],
      ['HYPE/USDC', true],
      ['@107', true],
      ['BTC', false],
      ['xyz:MU', false],
      // L'ancien `includes('-')` : un nom avec un tiret n'est pas un spot.
      ['xyz:TSLA-USDT', false],
    ])('reads %s as a spot: %s', (coin, spot) => {
      create();
      form.selectedCoin.set(coin);
      settle();

      expect(form.isSpot()).toBe(spot);
    });

    it('is false, and not undefined, when no market is selected', () => {
      create();

      expect(form.isSpot()).toBe(false);
    });
  });

  // Long / Short est le vocabulaire d'un perp : un outcome ne se prend ni long ni court, et `isSpot()` seul le
  // laissait en Long / Short. Sans actif choisi le libellé par défaut reste Long / Short.
  describe('the side vocabulary', () => {
    it.each([
      ['BTC', false],
      ['xyz:MU', false],
      ['PURR/USDC', true],
      ['@107', true],
      ['#10', true],
      ['+10', true],
      [':BTC', true],
    ])('uses Buy / Sell for %s: %s', (coin, buySell) => {
      create();
      form.selectedCoin.set(coin);
      settle();

      expect(form.usesBuySell()).toBe(buySell);
    });

    it('keeps Long / Short while no market is selected', () => {
      create();

      expect(form.usesBuySell()).toBe(false);
    });
  });

  /**
   * LA REQUÊTE DE PRIX N'EST ENVOYÉE QU'À UN PERP.
   *
   * `activeAssetData` est une requête de perps : mesuré le 2026-10-20 dans le navigateur, l'API répond
   * **500** pour l'outcome `#10` comme pour un spot. Le formulaire l'envoyait pourtant à tout marché qui
   * n'était pas un spot, puis affichait « Market data could not be loaded » avec un bouton Retry qui ne
   * pouvait jamais réussir.
   */
  describe('the price request', () => {
    async function readingOf(coin: string): Promise<unknown> {
      create((component) => (component.defaultCoin = coin));
      return firstValueFrom(form.fetchFn()());
    }

    it('asks activeAssetData for a perp, and only for its own name', async () => {
      await readingOf('BTC');

      expect(infoDouble.getActiveAssetData).toHaveBeenCalledTimes(1);
      expect(infoDouble.getActiveAssetData).toHaveBeenCalledWith('BTC');
    });

    it.each(['xyz:MU', 'kPEPE'])('asks it for the perp %s as well', async (coin) => {
      await readingOf(coin);

      expect(infoDouble.getActiveAssetData).toHaveBeenCalledWith(coin);
    });

    it.each(['PURR/USDC', 'HYPE/USDC', '@107', '#10', '+10', '#142000', ':BTC'])(
      'does not ask for %s, which is not a perp: it says the price check does not exist',
      async (coin) => {
        const reading = await readingOf(coin);

        expect(infoDouble.getActiveAssetData).not.toHaveBeenCalled();
        expect(reading).toBe(PRICE_CHECK_UNSUPPORTED);
      },
    );
  });

  describe('the market grid', () => {
    // Les valeurs de l'API (2026-10-19) ; ETH est listé AVANT ETHFI, comme dans l'univers réel.
    const UNIVERSE = {
      universe: [
        { name: 'ETH', szDecimals: 4, maxLeverage: 25 },
        { name: 'ETHFI', szDecimals: 1, maxLeverage: 5 },
        { name: 'MAV', szDecimals: 0, maxLeverage: 3 },
        { name: 'MAVIA', szDecimals: 1, maxLeverage: 3 },
      ],
    };

    const readFromUniverse = (coin: string) => {
      try {
        return of(readPerpMarketMeta(UNIVERSE as never, coin));
      } catch (error) {
        return throwError(() => error);
      }
    };

    function fill(sz: string, limit: string): void {
      form.sz.set(sz);
      form.limitPx.set(limit);
      settle();
    }

    beforeEach(() => {
      metaFor = readFromUniverse;
    });

    it('reads the grid of the market itself: ETHFI keeps its 1 decimal and its 5x, not those of ETH', () => {
      create((component) => (component.defaultCoin = 'ETHFI'));

      expect(form.marketMeta()).toBe('ok');
      expect(form.szDecimals()).toBe(1);
      expect(form.maxLeverage()).toBe(5);
    });

    it('sends the size as typed on MAVIA: 12.5 stays 12.5 instead of rounding to 13 on the grid of MAV', () => {
      create((component) => (component.defaultCoin = 'MAVIA'));
      fill('12.5', '1.2345');

      expect(form.buildOrderDetails().sz).toBe('12.5');
    });

    it('leaves the typed limit price alone on ETHFI: 0.52345 does not become 0.52', () => {
      create((component) => (component.defaultCoin = 'ETHFI'));
      fill('10', '0.52345');

      expect(form.buildOrderDetails().limitPx).toBe('0.52345');
    });

    // Une paire spot n'a pas de levier : la grille est celle de son jeton de base, et le levier d'un
    // perp précédent ne lui survit pas.
    describe('a spot pair', () => {
      it('takes the size grid of its base token and carries no leverage', () => {
        metaFor = (coin) =>
          coin === 'PURR/USDC'
            ? of({ kind: 'spot', szDecimals: 0 } as MarketMeta)
            : readFromUniverse(coin);
        create((component) => (component.defaultCoin = 'ETH'));
        expect(form.maxLeverage()).toBe(25);

        form.selectedCoin.set('PURR/USDC');
        settle();

        expect(form.marketMeta()).toBe('ok');
        expect(form.szDecimals()).toBe(0);
        expect(form.maxLeverage()).toBeNull();
      });
    });

    describe('a market it cannot read', () => {
      beforeEach(() => create((component) => (component.defaultCoin = 'ETHX')));

      it('blocks placement, and says which market and why', () => {
        fill('1', '2000');

        expect(form.marketMeta()).toBe('missing');
        expect(form.isFormInvalid()).toBe(true);
        expect(form.marketMetaMessage()).toContain('"ETHX"');
        expect(form.marketMetaMessage()).toContain('no perp market named');
        expect(form.marketMetaMessage()).toContain('placing an order is disabled');
      });

      it('has no retry: a market missing from its meta does not appear by trying again', () => {
        expect(form.canRetryMarketMeta()).toBe(false);
      });

      it('refuses submit() itself, without calling the gateway: the button is not the only guard', () => {
        const placeOrder = vi.fn();
        (form as unknown as { hlGateway: { placeOrder: unknown } }).hlGateway.placeOrder =
          placeOrder;
        fill('1', '2000');

        form.submit();

        expect(placeOrder).not.toHaveBeenCalled();
        expect(form.error()).toContain('could not be read');
      });

      it('keeps the default grid out of the picture: nothing it reads can be mistaken for the market', () => {
        expect(form.maxLeverage()).toBeNull();
        expect(form.marketMeta()).not.toBe('ok');
      });
    });

    // Observé dans le navigateur le 2026-10-19 : après une lecture réussie, un échec sur le MÊME marché
    // laissait « Cross · 5x / 5x » affiché sous un bandeau qui disait la grille illisible.
    describe('a read that fails after one that succeeded, on the same market', () => {
      it.each([
        [
          'the market is no longer in its meta',
          () => throwError(() => new MarketMetaError('not-found', 'gone')),
        ],
        ['the meta no longer loads', () => throwError(() => new Error('network down'))],
      ])('forgets the leverage it had read, when %s', (_, failing) => {
        create((component) => (component.defaultCoin = 'ETHFI'));
        expect(form.maxLeverage()).toBe(5);

        metaFor = failing as typeof metaFor;
        form.retryMarketMeta();
        settle();

        expect(form.marketMeta()).not.toBe('ok');
        expect(form.maxLeverage()).toBeNull();
      });
    });

    describe('a meta that does not load', () => {
      let fails: boolean;

      beforeEach(() => {
        fails = true;
        metaFor = (coin) =>
          fails ? throwError(() => new Error('network down')) : readFromUniverse(coin);
        create((component) => (component.defaultCoin = 'ETHFI'));
      });

      it('blocks placement and offers a retry: a transport failure may pass', () => {
        fill('1', '0.5');

        expect(form.marketMeta()).toBe('unavailable');
        expect(form.isFormInvalid()).toBe(true);
        expect(form.canRetryMarketMeta()).toBe(true);
        expect(form.marketMetaMessage()).toContain('could not be loaded');
      });

      it('unblocks once a retry reads the grid', () => {
        fails = false;

        form.retryMarketMeta();
        settle();
        // 100 × 0,5 $ = 50 $ : au-dessus du minimum de 10 $, donc seule la grille décidait.
        fill('100', '0.5');

        expect(form.marketMeta()).toBe('ok');
        expect(form.szDecimals()).toBe(1);
        expect(form.isFormInvalid()).toBe(false);
      });
    });

    describe('while the grid is loading', () => {
      it('blocks placement without crying wolf: no red notice for a state of a few instants', () => {
        const pending = new Subject<MarketMeta>();
        metaFor = () => pending;
        create((component) => (component.defaultCoin = 'ETHFI'));
        fill('1', '0.5');

        expect(form.marketMeta()).toBe('loading');
        expect(form.isFormInvalid()).toBe(true);
        expect(form.marketMetaMessage()).toBeNull();

        pending.next({ kind: 'perp', szDecimals: 1, maxLeverage: 5 });
        settle();

        expect(form.marketMeta()).toBe('ok');
      });

      it('still refuses submit() with a message, since a silent refusal is a silent failure', () => {
        const pending = new Subject<MarketMeta>();
        metaFor = () => pending;
        create((component) => (component.defaultCoin = 'ETHFI'));
        fill('1', '0.5');

        form.submit();

        expect(form.error()).toContain('still loading');
      });
    });

    describe('changing market', () => {
      it('ignores the answer of the market it left: the old grid does not overwrite the new one', () => {
        const slow = new Subject<MarketMeta>();
        metaFor = (coin) => (coin === 'ETH' ? slow : readFromUniverse(coin));
        create((component) => (component.defaultCoin = 'ETH'));

        form.selectedCoin.set('ETHFI');
        settle();
        expect(form.szDecimals()).toBe(1);

        // ETH répond APRÈS : sa grille (4 décimales, 25x) ne doit pas remplacer celle d'ETHFI.
        slow.next({ kind: 'perp', szDecimals: 4, maxLeverage: 25 });
        settle();

        expect(form.szDecimals()).toBe(1);
        expect(form.maxLeverage()).toBe(5);
        expect(form.marketMeta()).toBe('ok');
      });

      it('ignores the failure of the market it left: its error does not block the new market', () => {
        const slow = new Subject<MarketMeta>();
        metaFor = (coin) => (coin === 'ETH' ? slow : readFromUniverse(coin));
        create((component) => (component.defaultCoin = 'ETH'));

        form.selectedCoin.set('ETHFI');
        settle();
        expect(form.marketMeta()).toBe('ok');

        // ETH échoue APRÈS : cette panne n'est pas celle d'ETHFI, dont la grille est lue.
        slow.error(new Error('network down'));
        settle();

        expect(form.marketMeta()).toBe('ok');
        expect(form.marketMetaMessage()).toBeNull();
        expect(form.szDecimals()).toBe(1);
      });

      it('forgets the leverage of the previous market until the new one is read', () => {
        create((component) => (component.defaultCoin = 'ETH'));
        expect(form.maxLeverage()).toBe(25);

        const pending = new Subject<MarketMeta>();
        metaFor = () => pending;
        form.selectedCoin.set('ETHFI');
        settle();

        expect(form.maxLeverage()).toBeNull();
        expect(form.marketMeta()).toBe('loading');
      });

      it('goes back to "none" when no market is selected any more', () => {
        create((component) => (component.defaultCoin = 'ETH'));

        form.selectedCoin.set('');
        settle();

        expect(form.marketMeta()).toBe('none');
        expect(form.marketMetaMessage()).toBeNull();
      });
    });
  });

  // Ce qui part est déjà sur la grille du marché : le gateway tronque le reste sans le dire.
  describe('the prices it sends', () => {
    const BRENTOIL = { universe: [{ name: 'xyz:BRENTOIL', szDecimals: 2, maxLeverage: 20 }] };
    const placeOrder = vi.fn(() => of({ status: 'ok' }));

    beforeEach(() => {
      placeOrder.mockClear();
      metaFor = (coin) =>
        coin === 'PURR/USDC'
          ? of({ kind: 'spot', szDecimals: 2 } as MarketMeta)
          : of(readPerpMarketMeta(BRENTOIL as never, coin));
    });

    function open(coin: string): void {
      create((component) => (component.defaultCoin = coin));
      (form as unknown as { hlGateway: { placeOrder: unknown } }).hlGateway.placeOrder = placeOrder;
      form.sz.set('1');
    }

    // Le déclencheur partait tel que saisi, tronqué à 88.552 ; le limite, arrondi à 88.553 : une vente dont le
    // limite est au-dessus du déclencheur peut se déclencher sans s'exécuter.
    it('sends a limit and a trigger typed equal as the same price', () => {
      open('xyz:BRENTOIL');
      form.orderKind.set('trigger');
      form.isMarket.set(false);
      settle();
      form.triggerPx.set('88.5525');
      settle();
      form.onLimitInput('88.5525');
      settle();

      const order = form.buildOrderDetails();

      expect(order.limitPx).toBe('88.553');
      expect(order.orderType).toMatchObject({ trigger: { triggerPx: '88.553' } });
    });

    // Ce qu'on lit est ce qui part, sans message à côté.
    it('shows, once a field is left, the very price it will send', () => {
      open('xyz:BRENTOIL');
      form.orderKind.set('trigger');
      form.isMarket.set(false);
      settle();
      form.triggerPx.set('85.5525');
      form.settle('triggerPx');
      settle();
      form.onLimitInput('81.27491');
      form.settle('limitPx');
      settle();

      const order = form.buildOrderDetails();

      expect([form.limitPx(), form.triggerPx()]).toEqual(['81.275', '85.553']);
      expect(order.limitPx).toBe(form.limitPx());
      expect(order.orderType).toMatchObject({ trigger: { triggerPx: form.triggerPx() } });
    });

    // Passer sur le déclencheur d'un ordre existant ne doit pas remplacer son vrai limite par le défaut.
    it('leaves an existing order as it is when its trigger field is only visited', () => {
      create(
        (component) =>
          (component.existingOrder = {
            oid: 1,
            coin: 'xyz:BRENTOIL',
            side: 'A',
            limitPx: '80.0',
            triggerPx: '85.50',
            sz: '1',
            reduceOnly: true,
            isTrigger: true,
            orderType: 'Stop Limit',
          } as unknown as HLFrontendOpenOrder),
      );

      form.settle('triggerPx');
      settle();

      expect(form.limitPx()).toBe('80.0');
    });

    // La grille en place est alors un défaut, ou celle du marché précédent.
    it('rewrites nothing while the grid of the market is not read', () => {
      metaFor = () => new Subject<MarketMeta>();
      open('xyz:BRENTOIL');
      form.limitPx.set('88.55251');
      form.sz.set('0.12345');

      form.settle('limitPx');
      form.settle('sz');

      expect(form.marketMeta()).toBe('loading');
      expect([form.limitPx(), form.sz()]).toEqual(['88.55251', '0.12345']);
    });

    it('keeps the decimals of a spot price', () => {
      open('PURR/USDC');
      form.limitPx.set('0.12346'); // cinq décimales : un perp de cette taille n'en prend que quatre.
      form.settle('limitPx');

      expect(form.limitPx()).toBe('0.12346');
      expect(form.buildOrderDetails().limitPx).toBe('0.12346');
    });

    it('sends nothing for a price the market cannot take, and says which one', () => {
      open('xyz:BRENTOIL');
      form.limitPx.set('0.00001');
      settle();

      form.submit();

      expect(placeOrder).not.toHaveBeenCalled();
      expect(form.error()).toContain('limit price "0.00001" cannot be sent');

      form.limitPx.set('88.5');
      form.submit();

      expect(placeOrder).toHaveBeenCalledTimes(1);
    });
  });

  /**
   * Un refus d'ensemble de l'exchange (HTTP 200, `status: 'err'`), relayé tel quel par le gateway :
   * la forme mesurée le 2026-10-29 pour un agent que Hyperliquid ne connaît pas.
   */
  describe('a refusal of the whole action by Hyperliquid', () => {
    const refusal = {
      status: 'err',
      response: 'User or API Wallet 0x18176fd945515d65b66f3c524278c6cd76202d17 does not exist.',
    };

    function gateway(): Record<string, unknown> {
      return (form as unknown as { hlGateway: Record<string, unknown> }).hlGateway;
    }

    it('shows the exchange text and places no protective order after a refused new order', () => {
      create((component) => (component.defaultCoin = 'BTC'));
      const placeOrders = vi.fn(() => of({ status: 'ok' }));
      gateway()['placeOrder'] = vi.fn(() => of(refusal));
      gateway()['placeOrders'] = placeOrders;
      form.protectiveOrders.set([{ id: 'p1', label: 'SL' } as never]);
      form.sz.set('0.001');
      form.limitPx.set('80000');
      settle();

      form.submit();

      expect(gateway()['placeOrder']).toHaveBeenCalledTimes(1);
      expect(form.error()).toBe(
        'Refused by Hyperliquid: User or API Wallet 0x18176fd945515d65b66f3c524278c6cd76202d17 does not exist.',
      );
      expect(placeOrders).not.toHaveBeenCalled();
    });

    // Un `modify` refusé peut avoir annulé l'ordre d'origine (mesuré le 2026-10-27) : on le dit.
    it('shows the exchange text after a refused modification, and says to check the order', () => {
      create(
        (component) =>
          (component.existingOrder = {
            oid: 1,
            coin: 'BTC',
            side: 'B',
            limitPx: '80000',
            sz: '0.001',
            reduceOnly: false,
            isTrigger: false,
            orderType: 'Limit',
          } as unknown as HLFrontendOpenOrder),
      );
      gateway()['modifyOrder'] = vi.fn(() => of(refusal));

      form.submit();

      expect(gateway()['modifyOrder']).toHaveBeenCalledTimes(1);
      expect(form.error()).toContain('Refused by Hyperliquid: User or API Wallet');
      expect(form.error()).toContain('the original may have been cancelled');
    });

    /**
     * Un `ok` qui porte un refus par ordre : la forme mesurée le 2026-11-09 pour un refus dans un
     * `batchModify` — celle qu'on attend depuis que la modification passe par un lot à une entrée.
     * L'annoncer « Order updated » serait le pire des deux affichages : dans chaque cas mesuré, l'ordre
     * visé n'existait plus.
     */
    it('does not call an accepted envelope carrying a refusal an update', () => {
      create(
        (component) =>
          (component.existingOrder = {
            oid: 1,
            coin: 'BTC',
            side: 'B',
            limitPx: '80000',
            sz: '0.001',
            reduceOnly: false,
            isTrigger: false,
            orderType: 'Limit',
          } as unknown as HLFrontendOpenOrder),
      );
      const dismiss = vi.fn();
      (form as unknown as { modalCtrl: { dismiss: unknown } }).modalCtrl.dismiss = dismiss;
      gateway()['modifyOrder'] = vi.fn(() =>
        of({
          status: 'ok',
          response: {
            type: 'order',
            data: {
              statuses: [
                {
                  error:
                    'Error placing new order during modify: Post only order would have immediately matched, bbo was 74940@74941.',
                },
              ],
            },
          },
        }),
      );

      form.submit();

      expect(form.error()).toContain(
        'Refused by Hyperliquid: Error placing new order during modify',
      );
      expect(form.error()).toContain('the original may have been cancelled');
      expect(dismiss).not.toHaveBeenCalled();
    });

    // Une modification remplace l'ordre : la page de détail doit savoir sous quel oid (W4, 2026-11-09).
    it('hands the new oid to the page that opened the form', () => {
      create(
        (component) =>
          (component.existingOrder = {
            oid: 1,
            coin: 'BTC',
            side: 'B',
            limitPx: '80000',
            sz: '0.001',
            reduceOnly: false,
            isTrigger: false,
            orderType: 'Limit',
          } as unknown as HLFrontendOpenOrder),
      );
      const dismiss = vi.fn();
      (form as unknown as { modalCtrl: { dismiss: unknown } }).modalCtrl.dismiss = dismiss;
      gateway()['modifyOrder'] = vi.fn(() =>
        of({
          status: 'ok',
          response: { type: 'order', data: { statuses: [{ resting: { oid: 599951351972 } }] } },
        }),
      );

      form.submit();

      expect(form.error()).toBeNull();
      expect(dismiss).toHaveBeenCalledWith({ kind: 'resting', oid: 599951351972 }, 'confirm');
    });

    // Vu à l'écran le 2026-11-12 (mesure 7) : le texte de l'exchange n'a pas de point, et la phrase suivante s'y collait.
    it('separates the exchange text from the hint that follows it', () => {
      create(
        (component) =>
          (component.existingOrder = {
            oid: 1,
            coin: 'BTC',
            side: 'B',
            limitPx: '80000',
            sz: '0.001',
            reduceOnly: false,
            isTrigger: false,
            orderType: 'Limit',
          } as unknown as HLFrontendOpenOrder),
      );
      gateway()['modifyOrder'] = vi.fn(() =>
        of({ status: 'err', response: 'Cannot modify canceled or filled order' }),
      );

      form.submit();

      expect(form.error()).toBe(
        'Refused by Hyperliquid: Cannot modify canceled or filled order. Check the open orders: the original may have been cancelled.',
      );
    });
  });

  /**
   * L'ordre part d'abord, ses protections ensuite, dans un second envoi. Trois défauts reproduits le
   * 2026-12-30 : un stop refusé fermait le formulaire, un second appui pendant son envoi passait un
   * second ordre, et des protections masquées par « Trigger » partaient quand même.
   */
  describe('the protective orders of a limit order', () => {
    const SL = {
      id: 'sl',
      kind: 'sl',
      label: 'Stop Loss',
      sizePercent: 100,
      priceOffsetPercent: 2,
      isMarket: true,
    } as const;
    const TP = {
      id: 'tp',
      kind: 'tp',
      label: 'Take Profit',
      sizePercent: 100,
      priceOffsetPercent: 3,
      isMarket: true,
    } as const;
    const reply = (...statuses: object[]) => ({
      status: 'ok',
      response: { type: 'order', data: { statuses } },
    });
    const RESTING = { resting: { oid: 7 } };
    const REFUSED = { error: 'Insufficient margin' };

    let placeOrder: ReturnType<typeof vi.fn>;
    let placeOrders: ReturnType<typeof vi.fn>;
    let dismiss: ReturnType<typeof vi.fn>;

    /** Un long limite de 0,001 BTC à 80 000 : un stop à 2 % vaut 78,4 $, au-dessus du minimum. */
    function limitLong(...protections: (typeof SL | typeof TP)[]): void {
      create((component) => (component.defaultCoin = 'BTC'));
      placeOrder = vi.fn(() => of(reply(RESTING)));
      placeOrders = vi.fn(() => of(reply(...protections.map(() => RESTING))));
      dismiss = vi.fn(() => Promise.resolve(true));
      const internals = form as unknown as {
        hlGateway: Record<string, unknown>;
        modalCtrl: Record<string, unknown>;
      };
      internals.hlGateway['placeOrder'] = placeOrder;
      internals.hlGateway['placeOrders'] = placeOrders;
      internals.modalCtrl['dismiss'] = dismiss;
      form.sz.set('0.001');
      form.limitPx.set('80000');
      form.protectiveOrders.set([...protections]);
      settle();
    }

    /** Les déclencheurs envoyés au `call`-ième envoi de protections. */
    function sentTriggers(call = 0): { asset: unknown; triggerPx: string; tpsl: string }[] {
      const [orders] = placeOrders.mock.calls[call] as [
        { assetName: string; orderType: { trigger: { triggerPx: string; tpsl: string } } }[],
      ];
      return orders.map((o) => ({
        asset: o.assetName,
        triggerPx: o.orderType.trigger.triggerPx,
        tpsl: o.orderType.trigger.tpsl,
      }));
    }

    it('closes once the order and its stop are both placed', () => {
      limitLong(SL);

      form.submit();

      expect(placeOrder).toHaveBeenCalledTimes(1);
      expect(sentTriggers()).toEqual([{ asset: 'BTC', triggerPx: '78400', tpsl: 'sl' }]);
      expect(form.unprotected()).toBeNull();
      expect(dismiss).toHaveBeenCalledWith(null, 'confirm');
    });

    it('stays open when the stop is refused, and says the order is there without it', () => {
      limitLong(SL);
      placeOrders.mockReturnValueOnce(of(reply(REFUSED)));

      form.submit();

      expect(dismiss).not.toHaveBeenCalled();
      expect(form.unprotected()).toMatchObject({
        exposure: 'Order placed',
        message: 'Stop Loss: Insufficient margin',
      });
      expect(form.unprotectedTitle()).toBe('Order placed — not protected');
    });

    // Vu à l'écran le 2026-12-31 : le stop posé, seul le Take Profit refusé, et « not protected ».
    it('does not call the order unprotected when only a take profit is missing', () => {
      limitLong(SL, TP);
      placeOrders.mockReturnValueOnce(of(reply(RESTING, REFUSED)));

      form.submit();

      expect(form.unprotectedTitle()).toBe('Order placed — Take Profit missing');
    });

    // « Order placed » sur un ordre déjà rempli cacherait qu'une position est ouverte, donc nue.
    it('speaks of a position when the limit order filled at once', () => {
      limitLong(SL);
      placeOrder.mockReturnValueOnce(
        of(reply({ filled: { totalSz: '0.001', avgPx: '80000.0', oid: 7 } })),
      );
      placeOrders.mockReturnValueOnce(of(reply(REFUSED)));

      form.submit();

      expect(form.unprotectedTitle()).toBe('Position open — not protected');
    });

    it('stays open when the reply about the stop is lost: it may have been placed', () => {
      limitLong(SL);
      placeOrders.mockReturnValueOnce(throwError(() => new HttpErrorResponse({ status: 502 })));

      form.submit();

      expect(dismiss).not.toHaveBeenCalled();
      expect(form.unprotected()?.message).toContain('They may have been placed');
    });

    it('retries the missing protection only, never the order, then closes', () => {
      limitLong(SL, TP);
      placeOrders.mockReturnValueOnce(of(reply(RESTING, REFUSED)));
      form.submit();
      expect(form.unprotected()?.items.map((p) => p.id)).toEqual(['tp']);

      form.retryProtection();

      expect(placeOrder).toHaveBeenCalledTimes(1);
      expect(sentTriggers(1)).toEqual([{ asset: 'BTC', triggerPx: '82400', tpsl: 'tp' }]);
      expect(form.unprotected()).toBeNull();
      expect(dismiss).toHaveBeenCalledWith(null, 'confirm');
    });

    it('sends the order once, even tapped again while the stop is on its way', () => {
      limitLong(SL);
      placeOrders.mockReturnValueOnce(new Subject());

      form.submit();
      expect(form.isFormInvalid()).toBe(true);
      expect(form.busyLabel()).toBe('Placing protective orders…');
      form.submit();

      expect(placeOrder).toHaveBeenCalledTimes(1);
    });

    // Changer de type après coup ne rouvre pas l'envoi : l'ordre accepté est toujours là.
    it('stays locked after the order went, whatever kind is chosen next', () => {
      limitLong(SL);
      placeOrders.mockReturnValueOnce(of(reply(REFUSED)));
      form.submit();

      form.orderKind.set('trigger');
      settle();
      form.triggerPx.set('78000');
      settle();
      form.submit();

      expect(form.isFormInvalid()).toBe(true);
      expect(placeOrder).toHaveBeenCalledTimes(1);
    });

    // Un refus n'a rien posé : le formulaire doit pouvoir corriger et renvoyer.
    it('does not lock the form when the order itself is refused', () => {
      limitLong(SL);
      placeOrder.mockReturnValueOnce(of(reply(REFUSED)));

      form.submit();

      expect(form.error()).toBe('Failed: Insufficient margin');
      expect(form.isFormInvalid()).toBe(false);
      expect(placeOrders).not.toHaveBeenCalled();
    });

    it('asks the caller to read again when the form is closed on a missing stop', () => {
      limitLong(SL);
      placeOrders.mockReturnValueOnce(of(reply(REFUSED)));
      form.submit();

      form.dismiss();

      expect(dismiss).toHaveBeenCalledWith(null, 'confirm');
    });

    // Le formulaire reste modifiable pendant l'envoi : le stop suit l'ordre parti, pas l'écran.
    it('protects the order that went, not what the form shows when the reply arrives', () => {
      limitLong(SL);
      const pending = new Subject();
      placeOrder.mockReturnValueOnce(pending);
      form.submit();

      form.limitPx.set('70000');
      form.isBuy.set(false);
      form.protectiveOrders.set([]);
      settle();
      pending.next(reply(RESTING));

      expect(sentTriggers()).toEqual([{ asset: 'BTC', triggerPx: '78400', tpsl: 'sl' }]);
    });

    it('sends no protection the screen hides: a trigger order goes alone', () => {
      limitLong(SL);

      form.orderKind.set('trigger');
      settle();
      form.triggerPx.set('78000');
      settle();
      form.submit();

      expect(placeOrder).toHaveBeenCalledTimes(1);
      expect(placeOrders).not.toHaveBeenCalled();
      expect(dismiss).toHaveBeenCalledWith(null, 'confirm');
    });

    // Fermer un long est une vente : son « stop » serait un achat, qui ne protège pas ce qui reste.
    it('sends no protection with a reduce-only order, and says why', () => {
      limitLong(SL);

      form.reduceOnly.set(true);
      settle();
      form.submit();

      expect(form.visibleProtections()).toEqual([]);
      expect(form.canAddProtectiveOrder()).toBe(false);
      expect(form.protectionsNote()).toContain('None with Reduce only');
      expect(placeOrder).toHaveBeenCalledTimes(1);
      expect(placeOrders).not.toHaveBeenCalled();
      expect(dismiss).toHaveBeenCalledWith(null, 'confirm');
    });

    it('gives the protections back when reduce-only is switched off', () => {
      limitLong(SL);
      form.reduceOnly.set(true);
      settle();

      form.reduceOnly.set(false);
      settle();

      expect(form.visibleProtections()).toEqual([SL]);
      expect(form.protectionsNote()).toBeNull();
    });

    // Une protection trop petite mais masquée bloquerait un ordre sans que rien à l'écran le montre.
    it('does not block a reduce-only order on a protection it does not send', () => {
      limitLong({ ...SL, sizePercent: 1 } as unknown as typeof SL);
      expect(form.blockedReason()?.text).toContain('A protective order is under 10 $');

      form.reduceOnly.set(true);
      settle();

      expect(form.blockedReason()).toBeNull();
    });

    it('says what to fill in before a protection can be added', () => {
      limitLong();
      form.sz.set('');
      settle();

      expect(form.canAddProtectiveOrder()).toBe(false);
      expect(form.protectionsNote()).toBe('Set a price and a size first.');
    });

    // Mesuré le 2026-12-31 : le bouton restait actif, et « NaN » partait au gateway.
    it.each(['', 'abc'])('does not send an order whose size is "%s"', (sz) => {
      limitLong();
      form.sz.set(sz);
      settle();
      expect(form.isFormInvalid()).toBe(true);

      form.submit();

      expect(form.error()).toBe('To place this order: enter a size.');
      expect(placeOrder).not.toHaveBeenCalled();
    });

    it('shows the protections again when going back to a limit order', () => {
      limitLong(SL);
      form.orderKind.set('trigger');
      settle();

      form.orderKind.set('limit');
      settle();

      expect(form.showProtectiveSection()).toBe(true);
      expect(form.protectiveOrders()).toEqual([SL]);
    });

    // Sans réponse, l'ordre est peut-être au carnet : renvoyer sans regarder le passerait deux fois.
    it.each([0, 502])('says the order may have gone through on a status %i', (status) => {
      limitLong(SL);
      placeOrder.mockReturnValueOnce(throwError(() => new HttpErrorResponse({ status })));

      form.submit();

      expect(form.error()).toContain(
        'It may have gone through: check the open orders before sending again.',
      );
      expect(form.isFormInvalid()).toBe(false);
      expect(placeOrders).not.toHaveBeenCalled();
    });

    it('does not say so when the gateway refused before sending', () => {
      limitLong(SL);
      placeOrder.mockReturnValueOnce(
        throwError(() => new HttpErrorResponse({ status: 400, error: { message: 'Bad size' } })),
      );

      form.submit();

      expect(form.error()).toBe('Bad size');
    });
  });
});
