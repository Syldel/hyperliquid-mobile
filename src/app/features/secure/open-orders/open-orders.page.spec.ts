import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap, Router } from '@angular/router';
import { AuthService } from '@auth/auth.service';
import { ModalController } from '@ionic/angular/standalone';
import { AccountActivityService } from '@services/account-activity.service';
import { AppLifecycleService } from '@services/app-lifecycle.service';
import { HyperliquidInfoService } from '@services/hyperliquid-info.service';
import { HyperliquidMarketService } from '@services/hyperliquid-market.service';
import type { HLFrontendOpenOrder } from '@syldel/hl-shared-types';
import { firstValueFrom, Observable, of } from 'rxjs';
import { OpenOrdersPage } from './open-orders.page';

/**
 * Combien de fois la page lit les ordres ouverts — `frontendOpenOrders`, 20 de poids sur l'IP que le
 * gateway partage avec le bot de trading.
 *
 * `RefreshableLayoutComponent` recharge à chaque nouvelle `fetchFn` : c'est donc elle qu'on compte. Le
 * premier passage la reconstruisait deux fois — à la sélection des dex, puis dans `ionViewWillEnter` —
 * et la requête partait deux fois (mesuré le 2026-11-15, 4 ms d'écart).
 */
describe('OpenOrdersPage — reading the open orders', () => {
  let page: OpenOrdersPage;
  let reads: number;
  let lastFetchFn: unknown;

  /** Le nombre de chargements que le layout aurait lancés depuis le dernier appel. */
  const reloadsSinceLastCheck = () => {
    const current = page.fetchFn();
    const changed = current !== lastFetchFn ? 1 : 0;
    lastFetchFn = current;
    return changed;
  };

  /** Ce que fait le layout : appeler la fonction de chargement en cours. */
  const runLoad = async () => {
    const fn = page.fetchFn();
    if (fn === null) throw new Error('nothing to load');
    const result = fn();
    await firstValueFrom(result as Observable<unknown>);
  };

  beforeEach(() => {
    reads = 0;
    TestBed.configureTestingModule({
      providers: [
        {
          provide: HyperliquidInfoService,
          useValue: {
            getFrontendOpenOrders: () => {
              reads++;
              return of([]);
            },
          },
        },
        { provide: HyperliquidMarketService, useValue: {} },
        { provide: AppLifecycleService, useValue: { foregroundCount: signal(0) } },
        { provide: ActivatedRoute, useValue: { queryParamMap: of(convertToParamMap({})) } },
        { provide: AuthService, useValue: {} },
        { provide: Router, useValue: { navigate: () => Promise.resolve(true) } },
      ],
    });
    page = TestBed.runInInjectionContext(() => new OpenOrdersPage());
    lastFetchFn = page.fetchFn();
  });

  // Une liste vide d'attente se lisait « No open order found » : avant la sélection, rien à charger.
  it('has nothing to load before the dex selection is known', () => {
    expect(page.fetchFn()).toBeNull();
  });

  // L'ordre mesuré dans le navigateur : la sélection restaurée, puis le hook d'entrée.
  // Compté après **chaque** étape : deux reconstructions successives ne laissent voir que la dernière.
  it('loads once on first entry when the dex selection comes first', async () => {
    page.onSelectionChanged(['']);
    let reloads = reloadsSinceLastCheck();
    page.ionViewWillEnter();
    reloads += reloadsSinceLastCheck();

    expect(reloads).toBe(1);
    await runLoad();
    expect(reads).toBe(1);
  });

  // L'ordre possible sur un téléphone, où le stockage répond plus lentement.
  it('loads once on first entry when the dex selection comes after', async () => {
    page.ionViewWillEnter();
    let reloads = reloadsSinceLastCheck();
    page.onSelectionChanged(['']);
    reloads += reloadsSinceLastCheck();

    expect(reloads).toBe(1);
    await runLoad();
    expect(reads).toBe(1);
  });

  // Le retour depuis le détail d'un ordre : il a pu être modifié ou annulé, la liste doit le montrer.
  it('reads the orders again when coming back to the page', () => {
    page.onSelectionChanged(['']);
    page.ionViewWillEnter();
    reloadsSinceLastCheck();

    page.ionViewWillEnter();

    expect(reloadsSinceLastCheck()).toBe(1);
  });
});

/**
 * Sous quel nom la page filtre quand on l'ouvre sur une paire (`?coin=`), depuis son chart ou le détail d'un ordre.
 *
 * Les deux passent le nom de l'exchange, et la liste compare par égalité exacte. La page le remettait en
 * majuscules : ouverte sur `kPEPE`, elle cherchait `KPEPE` et disait « No open order found » avec un ordre
 * ouvert. Sept perps portent une minuscule (lu dans `allPerpMetas` le 2026-12-22).
 */
describe('OpenOrdersPage — opened on one market', () => {
  const COINS = ['BTC', 'kPEPE', 'xyz:BRENTOIL', '@107', 'PURR/USDC'];
  const orders = COINS.map(
    (coin, oid) => ({ coin, oid, side: 'B' }) as unknown as HLFrontendOpenOrder,
  );

  let page: OpenOrdersPage;
  /** Le marché que reçoit le formulaire d'un nouvel ordre. */
  let formCoins: unknown[];
  /** Ce qui se passe pendant que le formulaire est ouvert, et le rôle avec lequel il se ferme. */
  let whileOpen: () => void;
  let closingRole: string;

  const openOn = (coin: string) => {
    formCoins = [];
    whileOpen = () => {};
    closingRole = 'cancel';
    TestBed.configureTestingModule({
      providers: [
        { provide: HyperliquidInfoService, useValue: {} },
        { provide: HyperliquidMarketService, useValue: { resolveCoins: () => of(new Map()) } },
        { provide: AppLifecycleService, useValue: { foregroundCount: signal(0) } },
        { provide: ActivatedRoute, useValue: { queryParamMap: of(convertToParamMap({ coin })) } },
        { provide: AuthService, useValue: {} },
        { provide: Router, useValue: {} },
        {
          provide: ModalController,
          useValue: {
            create: async (options: { componentProps: { defaultCoin: unknown } }) => {
              formCoins.push(options.componentProps.defaultCoin);
              return {
                present: async () => whileOpen(),
                onWillDismiss: async () => ({ role: closingRole }),
              };
            },
          },
        },
      ],
    });
    page = TestBed.runInInjectionContext(() => new OpenOrdersPage());
    page.ngOnInit();
    page.onDataLoaded(orders);
  };

  it.each(COINS)('shows the orders of %s, and only those', (coin) => {
    openOn(coin);

    expect(page.filteredOrders().map((order) => order.coin)).toEqual([coin]);
  });

  // La grille d'un marché se lit par égalité exacte : sous `KPEPE`, le formulaire le refusait.
  it('hands that market to the form of a new order as the exchange writes it', async () => {
    openOn('kPEPE');

    await page.openAddModal();

    expect(formCoins).toEqual(['kPEPE']);
  });

  /**
   * Le bouton retour d'Android ferme un formulaire resté ouvert (stop refusé, réponse perdue) avec le
   * rôle `backdrop`. Une liste sans l'ordre qui vient de partir ferait croire qu'il n'est pas passé.
   */
  it('reads the orders again when the form is left by the back button after an order went', async () => {
    openOn('BTC');
    page.onSelectionChanged(['']);
    const before = page.fetchFn();
    whileOpen = () => TestBed.inject(AccountActivityService).record('place');
    closingRole = 'backdrop';

    await page.openAddModal();

    expect(page.fetchFn()).not.toBe(before);
  });

  // La liste coûte 20 de poids : regarder le formulaire sans rien envoyer ne la relit pas.
  it('does not read the orders again when nothing was sent', async () => {
    openOn('BTC');
    page.onSelectionChanged(['']);
    const before = page.fetchFn();
    closingRole = 'backdrop';

    await page.openAddModal();

    expect(page.fetchFn()).toBe(before);
  });
});
