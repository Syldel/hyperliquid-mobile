import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { TradingPair } from '@models/user.interface';
import { AvailableCapitalService } from '@services/available-capital.service';
import { BotService } from '@services/bot.service';
import { ModalController } from '@ionic/angular/standalone';
import type {
  ExchangesMetaResponse,
  LatentOrderEntry,
  LogicalGroup,
  ProtectiveOrderEntry,
  StrategyMeta,
} from '@syldel/trading-shared-types';
import { NEVER, of, type Observable } from 'rxjs';
import {
  documentRules,
  toStrategyDocument,
  type StrategyDocument,
} from '../../../strategies/models/strategy-document.model';
import {
  TradingPairModalComponent,
  type TradingPairModalResult,
} from './trading-pair-modal.component';

/**
 * Le composant est testé sur son pré-remplissage, et sur lui seul.
 *
 * C'est là qu'un défaut est passé inaperçu longtemps : l'hydratation vivait
 * dans un `effect`, qui se ré-exécutait à la fermeture d'une modale ouverte
 * par-dessus et remettait le formulaire aux valeurs enregistrées, effaçant ce
 * que l'utilisateur venait de saisir. Rejouer ce déclencheur exact demanderait
 * le cycle de vie des overlays Ionic ; c'est la **propriété** qui est vérifiée
 * ici — hydrater n'a lieu qu'une fois, quoi qu'on appelle.
 */
const ADVANCED_RULES: StrategyMeta = {
  name: 'Advanced Logical Rules',
  shortname: 'advanced-rules',
  description: 'Trees of logical conditions',
  parameters: [
    { id: 'long.entry', label: 'Long Entry Rules', type: 'rule-builder', defaultValue: null },
    { id: 'long.exit', label: 'Long Exit Rules', type: 'rule-builder', defaultValue: null },
  ],
};

/**
 * Une stratégie codée en dur, donc sans paramètre : le pendant d'une stratégie
 * à règles dans toutes les assertions qui suivent.
 *
 * Elle s'appelait `tol-langit-atr-v7-pro` jusqu'au 2026-10-07, date à laquelle
 * le bot l'a retirée — le rule-builder l'exprimant intégralement. Un double qui
 * nomme une stratégie que le serveur ne sert plus décrit une réponse
 * impossible, et ce dépôt tient qu'une simulation qui mente est pire que pas de
 * simulation.
 */
const ORACLE_FLOW: StrategyMeta = {
  name: 'Oracle Flow Reversion',
  shortname: 'oracle-flow-reversion',
};

const META = {
  intervals: ['60', '240'],
  exchanges: ['hyperliquid'],
  strategies: { hyperliquid: [ORACLE_FLOW, ADVANCED_RULES] },
  globalOptions: {
    exitBehaviors: [{ label: 'No Algo Exit', value: 'NO_ALGO_EXIT', description: '' }],
  },
} as unknown as ExchangesMetaResponse;

function pair(overrides: Partial<TradingPair> = {}): TradingPair {
  return {
    name: 'SOL',
    ratio: 20,
    interval: '60',
    enabled: true,
    // `exitBehavior` vit dans la stratégie depuis trading-shared-types 0.36.0.
    strategy: {
      name: 'Oracle Flow Reversion',
      shortname: 'oracle-flow-reversion',
      exitBehavior: 'NO_ALGO_EXIT' as never,
    },
    ...overrides,
  } as TradingPair;
}

describe('TradingPairModalComponent prefill', () => {
  let fixture: ComponentFixture<TradingPairModalComponent>;
  let component: TradingPairModalComponent;

  function mount(edited: TradingPair | undefined): void {
    fixture = TestBed.createComponent(TradingPairModalComponent);
    component = fixture.componentInstance;
    if (edited) {
      fixture.componentRef.setInput('editPair', edited);
      fixture.componentRef.setInput('editExchangeKey', 'hyperliquid');
    }
    fixture.detectChanges();
  }

  beforeEach(() => {
    TestBed.configureTestingModule({
      imports: [TradingPairModalComponent],
      providers: [
        {
          provide: BotService,
          useValue: {
            getExchangeFormMetadata: () => of(META),
            indicators: signal([]),
            transforms: signal([]),
            validateStrategy: () => of({ valid: true, issues: [] }),
          },
        },
        {
          provide: AvailableCapitalService,
          useValue: {
            // La forme réelle du service : un statut, puis un montant.
            getAvailableCapital: () => of({ status: 'ok', asset: 'USDC', amount: 1000 }),
          },
        },
      ],
    });
  });

  it('copies the edited pair into the form', () => {
    mount(pair());

    expect(component.form.getRawValue()).toMatchObject({
      exchangeKey: 'hyperliquid',
      pairName: 'SOL',
      ratio: 20,
      interval: '60',
      enabled: true,
      exitBehavior: 'NO_ALGO_EXIT',
    });
  });

  /**
   * Le défaut, verrouillé. Ce que l'utilisateur a saisi doit survivre à une
   * seconde hydratation — ce que la fermeture d'une sous-modale provoquait.
   */
  it('does not overwrite what the user changed when it runs again', () => {
    mount(pair());
    component.form.patchValue({ ratio: 42, pairName: 'BTC' });

    component.ngOnInit();

    expect(component.form.getRawValue().ratio).toBe(42);
    expect(component.form.getRawValue().pairName).toBe('BTC');
  });

  it('keeps the rules the user picked when it runs again', () => {
    mount(
      pair({
        strategy: {
          name: 'Stored',
          shortname: 'advanced-rules',
          exitBehavior: 'STRATEGY_SIGNAL',
          long: {
            signals: {
              enabled: true,
              entry: { type: 'logical', operator: 'AND', conditions: [] },
            },
          },
        },
      } as Partial<TradingPair>),
    );
    expect(component.ruleDocument()?.name).toBe('Stored');

    // L'utilisateur en choisit une autre dans sa bibliothèque.
    component.ruleDocument.set({
      id: 'st_picked',
      name: 'Picked',
      block: { exitBehavior: 'STRATEGY_SIGNAL' },
      createdAt: 1,
      updatedAt: 1,
      schemaVersion: 1,
    });

    component.ngOnInit();

    expect(component.ruleDocument()?.name).toBe('Picked');
  });

  /**
   * Le contrôle `strategy` porte le *schéma* du formulaire, que seul
   * `/exchanges/meta` fournit : il est rebranché sur le catalogue par
   * `shortname`, jamais recopié depuis la paire enregistrée.
   */
  it('resolves the strategy from the catalogue rather than from the stored pair', () => {
    mount(pair());

    expect(component.form.getRawValue().strategy).toBe(ORACLE_FLOW);
  });

  // Le bot aiguille sur `shortname` : une paire héritée qui n'en a pas ne peut
  // pas être ré-enregistrée telle quelle.
  it('leaves the selector empty for a pair whose strategy is not in the catalogue', () => {
    mount(pair({ strategy: { name: 'Neural Momentum Strategy' } } as Partial<TradingPair>));

    expect(component.form.getRawValue().strategy).toBeNull();
    expect(component.isValid()).toBe(false);
  });

  it('hydrates the rules of an advanced-rules pair', () => {
    mount(
      pair({
        strategy: {
          name: 'Breakout',
          shortname: 'advanced-rules',
          exitBehavior: 'STRATEGY_SIGNAL',
          long: {
            signals: {
              enabled: true,
              entry: { type: 'logical', operator: 'AND', conditions: [] },
            },
          },
        },
      } as Partial<TradingPair>),
    );

    expect(component.ruleDocument()?.name).toBe('Breakout');
    expect(documentRules(component.ruleDocument()!)).toEqual({
      long: { entry: { type: 'logical', operator: 'AND', conditions: [] } },
    });
  });

  it('leaves an empty form when no pair is being edited', () => {
    mount(undefined);

    expect(component.form.getRawValue().pairName).toBe('');
    expect(component.ruleDocument()).toBeNull();
  });
});

/**
 * Le pendant du test « leaves the selector empty » ci-dessus : laisser le
 * champ vide était correct, mais muet. Ces invariants disent quand la modale
 * doit parler — et surtout quand elle doit se taire.
 */
describe('TradingPairModalComponent stalled strategy notice', () => {
  let fixture: ComponentFixture<TradingPairModalComponent>;
  let component: TradingPairModalComponent;

  function mount(edited: TradingPair | undefined, metadata = of(META)): void {
    TestBed.configureTestingModule({
      imports: [TradingPairModalComponent],
      providers: [
        {
          provide: BotService,
          useValue: {
            getExchangeFormMetadata: () => metadata,
            indicators: signal([]),
            transforms: signal([]),
            validateStrategy: () => of({ valid: true, issues: [] }),
          },
        },
        {
          provide: AvailableCapitalService,
          useValue: {
            // La forme réelle du service : un statut, puis un montant.
            getAvailableCapital: () => of({ status: 'ok', asset: 'USDC', amount: 1000 }),
          },
        },
      ],
    });

    fixture = TestBed.createComponent(TradingPairModalComponent);
    component = fixture.componentInstance;
    if (edited) {
      fixture.componentRef.setInput('editPair', edited);
      fixture.componentRef.setInput('editExchangeKey', 'hyperliquid');
    }
    fixture.detectChanges();
  }

  afterEach(() => TestBed.resetTestingModule());

  it('announces a pair the bot cannot route, rather than only emptying the selector', () => {
    mount(pair({ strategy: { name: 'Neural Momentum Strategy' } } as Partial<TradingPair>));

    expect(component.storedStrategyStatus()).toBe('missing-shortname');
    expect(component.showStalledStrategy()).toBe(true);
  });

  it('announces a strategy the catalogue no longer offers', () => {
    mount(
      pair({
        strategy: {
          name: 'Neural Momentum Strategy',
          shortname: 'neural-momentum',
          exitBehavior: 'STRATEGY_SIGNAL',
        },
      } as Partial<TradingPair>),
    );

    expect(component.storedStrategyStatus()).toBe('unknown-shortname');
    expect(component.showStalledStrategy()).toBe(true);
  });

  it('stops announcing once a strategy has been picked', () => {
    // La bannière explique pourquoi le sélecteur est vide ; la garder affichée
    // après un choix décrirait un état que l'écran ne montre plus.
    mount(pair({ strategy: { name: 'Neural Momentum Strategy' } } as Partial<TradingPair>));
    expect(component.showStalledStrategy()).toBe(true);

    component.form.patchValue({ strategy: ADVANCED_RULES });

    expect(component.showStalledStrategy()).toBe(false);
  });

  it('says nothing about a pair the catalogue still offers', () => {
    mount(pair());

    expect(component.storedStrategyStatus()).toBe('ok');
    expect(component.showStalledStrategy()).toBe(false);
  });

  it('never accuses a pair while the catalogue has not answered', () => {
    // Bot injoignable : le sélecteur est vide pour une tout autre raison, et
    // annoncer « plus proposée par le bot » serait un diagnostic faux.
    mount(pair(), NEVER);

    expect(component.storedStrategyStatus()).toBe('unverified');
    expect(component.showStalledStrategy()).toBe(false);
  });

  it('says nothing when a pair is being created', () => {
    mount(undefined);

    expect(component.showStalledStrategy()).toBe(false);
  });
});

/**
 * Une stratégie appartient à un exchange.
 *
 * Ce bloc est le seul à déclarer **deux** exchanges, et c'est tout son objet :
 * le bot n'en sert qu'un, ce qui rendait le catalogue aplati indiscernable du
 * catalogue correct. `spot-grid` n'existe que sur `binance`, `advanced-rules`
 * que sur `hyperliquid` — toute confusion entre les deux se voit.
 */
describe('TradingPairModalComponent exchange-scoped catalogue', () => {
  let fixture: ComponentFixture<TradingPairModalComponent>;
  let component: TradingPairModalComponent;

  const SPOT_GRID: StrategyMeta = { name: 'Spot Grid', shortname: 'spot-grid' };

  const TWO_EXCHANGES = {
    intervals: ['60', '240'],
    exchanges: ['hyperliquid', 'binance'],
    strategies: { hyperliquid: [ORACLE_FLOW, ADVANCED_RULES], binance: [SPOT_GRID] },
    globalOptions: {
      exitBehaviors: [{ label: 'No Algo Exit', value: 'NO_ALGO_EXIT', description: '' }],
    },
  } as unknown as ExchangesMetaResponse;

  function mount(
    edited: TradingPair | undefined,
    exchangeKey = 'hyperliquid',
    metadata: Observable<ExchangesMetaResponse> = of(TWO_EXCHANGES),
  ): void {
    TestBed.configureTestingModule({
      imports: [TradingPairModalComponent],
      providers: [
        {
          provide: BotService,
          useValue: {
            getExchangeFormMetadata: () => metadata,
            indicators: signal([]),
            transforms: signal([]),
            validateStrategy: () => of({ valid: true, issues: [] }),
          },
        },
        {
          provide: AvailableCapitalService,
          useValue: {
            // La forme réelle du service : un statut, puis un montant.
            getAvailableCapital: () => of({ status: 'ok', asset: 'USDC', amount: 1000 }),
          },
        },
      ],
    });

    fixture = TestBed.createComponent(TradingPairModalComponent);
    component = fixture.componentInstance;
    if (edited) {
      fixture.componentRef.setInput('editPair', edited);
      fixture.componentRef.setInput('editExchangeKey', exchangeKey);
    }
    fixture.detectChanges();
  }

  afterEach(() => TestBed.resetTestingModule());

  it('offers only the strategies of the selected exchange', () => {
    mount(
      pair({
        strategy: { name: 'Spot Grid', shortname: 'spot-grid', exitBehavior: 'STRATEGY_SIGNAL' },
      }),
      'binance',
    );

    expect(component.filteredStrategies()).toEqual([SPOT_GRID]);
  });

  it('resolves the edited pair within its own exchange', () => {
    // Le défaut reporté : la recherche portait sur
    // `Object.values(meta.strategies).flat()`, donc `spot-grid` se résolvait
    // quel que soit l'exchange de la paire.
    mount(
      pair({
        strategy: { name: 'Spot Grid', shortname: 'spot-grid', exitBehavior: 'STRATEGY_SIGNAL' },
      }),
      'binance',
    );

    expect(component.form.getRawValue().strategy).toBe(SPOT_GRID);
  });

  it('refuses to resolve a strategy served by another exchange', () => {
    // Le symptôme : un `ion-select` portant une valeur absente de ses options.
    mount(
      pair({
        strategy: { name: 'Spot Grid', shortname: 'spot-grid', exitBehavior: 'STRATEGY_SIGNAL' },
      }),
      'hyperliquid',
    );

    expect(component.form.getRawValue().strategy).toBeNull();
    expect(component.filteredStrategies()).not.toContain(SPOT_GRID);
    expect(component.storedStrategyStatus()).toBe('unknown-shortname');
    expect(component.showStalledStrategy()).toBe(true);
  });

  it('resolves a shortname the bot would route despite its casing', () => {
    // Le moteur compare sur `toLowerCase().trim()` : cette paire tourne. La
    // résolution comparait en `===` strict, laissant le sélecteur vide — et
    // le statut valant `ok`, aucune bannière ne l'expliquait.
    mount(
      pair({
        strategy: {
          name: 'Advanced',
          shortname: ' Advanced-Rules ',
          exitBehavior: 'STRATEGY_SIGNAL',
        },
      }),
    );

    expect(component.storedStrategyStatus()).toBe('ok');
    expect(component.form.getRawValue().strategy).toBe(ADVANCED_RULES);
  });

  it('drops a strategy the newly chosen exchange does not offer', () => {
    mount(pair());
    expect(component.form.getRawValue().strategy).toBe(ORACLE_FLOW);

    component.form.patchValue({ exchangeKey: 'binance' });

    expect(component.form.getRawValue().strategy).toBeNull();
    expect(component.isValid()).toBe(false);
  });

  it('keeps a strategy the newly chosen exchange also offers', () => {
    // Effacer un choix encore valable serait aussi arbitraire que garder un
    // choix devenu faux.
    const bothExchanges = {
      ...TWO_EXCHANGES,
      strategies: { hyperliquid: [ORACLE_FLOW], binance: [ORACLE_FLOW] },
    } as unknown as ExchangesMetaResponse;
    mount(pair(), 'hyperliquid', of(bothExchanges));

    component.form.patchValue({ exchangeKey: 'binance' });

    expect(component.form.getRawValue().strategy).toBe(ORACLE_FLOW);
  });

  it('keeps the rules built so far when the strategy is dropped', () => {
    // Les règles appartiennent à l'utilisateur : `usesRules()` les exclut de
    // l'enregistrement tant qu'aucune stratégie ne les réclame, revenir en
    // arrière doit les retrouver.
    mount(
      pair({
        strategy: {
          name: 'Breakout',
          shortname: 'advanced-rules',
          exitBehavior: 'STRATEGY_SIGNAL',
          long: {
            signals: {
              enabled: true,
              entry: { type: 'logical', operator: 'AND', conditions: [] },
            },
          },
        },
      } as Partial<TradingPair>),
    );

    component.form.patchValue({ exchangeKey: 'binance' });

    expect(component.form.getRawValue().strategy).toBeNull();
    expect(component.ruleDocument()?.name).toBe('Breakout');
  });

  it('announces an exchange the bot declares nothing for', () => {
    // Un sélecteur vide sans un mot serait indiscernable d'un chargement ou
    // d'un bug d'affichage.
    mount(undefined);
    component.form.patchValue({ exchangeKey: 'kraken' });

    expect(component.filteredStrategies()).toEqual([]);
    expect(component.undeclaredExchange()).toBe('kraken');
    expect(component.showUndeclaredExchange()).toBe(true);
  });

  it('names the exchange, not the strategy, when the stored exchange is gone', () => {
    // Le statut reste `unknown-shortname` — la paire ne tourne pas — mais le
    // motif affiché doit désigner le bon coupable.
    mount(pair(), 'kraken');

    expect(component.storedStrategyStatus()).toBe('unknown-shortname');
    expect(component.showStalledStrategy()).toBe(true);
    expect(component.storedExchangeUndeclared()).toBe(true);
    // Pas deux fois le même diagnostic à deux centimètres d'écart.
    expect(component.showUndeclaredExchange()).toBe(false);
  });

  /**
   * Le seul invariant de ce fichier qui s'assure sur le DOM, parce que le
   * défaut n'existait que là : les signaux étaient justes, la phrase affichée
   * ne l'était plus dès que l'utilisateur quittait l'exchange mort.
   */
  it('stops claiming nothing can be picked once the selector fills up', () => {
    mount(pair(), 'kraken');
    const text = () => (fixture.nativeElement as HTMLElement).textContent ?? '';

    expect(component.showStalledStrategy()).toBe(true);
    expect(text()).toContain('No strategy can be picked for the selected exchange');

    component.form.patchValue({ exchangeKey: 'hyperliquid' });
    fixture.detectChanges();

    expect(component.filteredStrategies().length).toBeGreaterThan(0);
    expect(text()).toContain('Pick a strategy below');
    expect(text()).not.toContain('No strategy can be picked');
  });

  it('accuses nothing while the catalogue has not answered', () => {
    mount(pair(), 'kraken', NEVER);

    expect(component.storedExchangeUndeclared()).toBe(false);
    expect(component.showUndeclaredExchange()).toBe(false);
  });
});

/**
 * Ce que l'enregistrement écrit, dans la forme par côté de
 * trading-shared-types 0.36.0 : `exitBehavior` dans la stratégie, les signaux
 * de chaque côté avec leur interrupteur, et les latents et protections de
 * chaque côté reconduits — ils appartiennent à la paire, et changer de règles
 * ne doit pas effacer en silence les TP/SL réglés ailleurs.
 */
describe('TradingPairModalComponent — what saving writes', () => {
  let fixture: ComponentFixture<TradingPairModalComponent>;
  let component: TradingPairModalComponent;
  let modalCtrl: { dismissed: { data: unknown; role?: string }[] };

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

  const LATENT: LatentOrderEntry = {
    orderType: 'limit',
    anchor: { source: 'MARKET' },
    distance: { unit: 'ATR', value: 1 },
    sizePercent: 50,
  };

  /** Une paire à règles longues, avec un latent long et un stop de chaque côté. */
  const sidedPair = (): TradingPair => ({
    name: 'SOL',
    ratio: 20,
    interval: '60',
    enabled: true,
    strategy: {
      name: 'Breakout',
      shortname: 'advanced-rules',
      exitBehavior: 'EXIT_ON_PROFIT_ONLY',
      long: {
        signals: { enabled: true, entry: ABOVE_100 },
        latent: [LATENT],
        protective: [STOP],
      },
      short: { protective: [{ ...STOP, distance: { unit: 'ATR', value: 3 } }] },
    },
  });

  function mount(edited: TradingPair): void {
    TestBed.configureTestingModule({
      imports: [TradingPairModalComponent],
      providers: [
        {
          provide: BotService,
          useValue: {
            getExchangeFormMetadata: () => of(META),
            indicators: signal([]),
            transforms: signal([]),
            validateStrategy: () => of({ valid: true, issues: [] }),
          },
        },
        {
          provide: AvailableCapitalService,
          useValue: {
            getAvailableCapital: () => of({ status: 'ok', asset: 'USDC', amount: 1000 }),
          },
        },
      ],
    });
    modalCtrl = TestBed.inject(ModalController) as unknown as typeof modalCtrl;
    modalCtrl.dismissed.length = 0;

    fixture = TestBed.createComponent(TradingPairModalComponent);
    component = fixture.componentInstance;
    fixture.componentRef.setInput('editPair', edited);
    fixture.componentRef.setInput('editExchangeKey', 'hyperliquid');
    fixture.detectChanges();
  }

  /** La paire telle qu'elle partirait vers le compte. */
  async function saved(): Promise<TradingPair> {
    await component.submit();
    const result = modalCtrl.dismissed.at(-1);
    expect(result?.role).toBe('confirm');
    return (result?.data as TradingPairModalResult).pair;
  }

  afterEach(() => TestBed.resetTestingModule());

  it('writes the exit behaviour into the strategy, not on the pair', async () => {
    mount(sidedPair());

    const pair = await saved();

    expect(pair.strategy?.exitBehavior).toBe('EXIT_ON_PROFIT_ONLY');
    expect('exitBehavior' in pair).toBe(false);
  });

  it('carries the latents and protections of each side over', async () => {
    mount(sidedPair());

    const pair = await saved();

    expect(pair.strategy?.long?.latent).toEqual([LATENT]);
    expect(pair.strategy?.long?.protective).toEqual([STOP]);
    expect(pair.strategy?.short?.protective).toEqual(sidedPair().strategy?.short?.protective);
  });

  // Éteindre un côté ne doit pas effacer ses règles : on les rallume plus tard.
  it('writes a side switched off with its rules kept and its signals disabled', async () => {
    mount(sidedPair());

    component.form.patchValue({ longActive: false });
    const pair = await saved();

    expect(pair.strategy?.long?.signals).toEqual({ enabled: false, entry: ABOVE_100 });
  });

  it('shows a side that was switched off as off when the pair is reopened', () => {
    const off = sidedPair();
    off.strategy!.long!.signals!.enabled = false;

    mount(off);

    expect(component.form.getRawValue().longActive).toBe(false);
    expect(documentRules(component.ruleDocument()!)).toEqual({ long: { entry: ABOVE_100 } });
  });

  // Le filet de la page, qui fait migrer avant d'ouvrir cette modale : sur
  // l'ancienne forme, latents et protections ne seraient pas reconduits.
  it('refuses to save a pair still in the pre-0.36.0 shape', async () => {
    mount({
      ...sidedPair(),
      strategy: {
        name: 'Breakout',
        shortname: 'advanced-rules',
        rules: { long: { entry: ABOVE_100 } },
        protective: { entries: [STOP] },
      },
    } as unknown as TradingPair);
    component.ruleDocument.set(
      toStrategyDocument(
        {
          name: 'Breakout',
          exitBehavior: 'STRATEGY_SIGNAL',
          long: { signals: { enabled: true, entry: ABOVE_100 } },
        },
        'st_x',
      ),
    );

    await expect(component.submit()).rejects.toThrow('pre-0.36.0 shape');
    expect(modalCtrl.dismissed).toHaveLength(0);
  });

  describe('the block of a library document (schema 2)', () => {
    /** Le builder ouvert depuis la paire : rend ce qu'il a reçu, et ce qu'il renverra. */
    function builderReturning(returned: StrategyDocument | null): { opened?: StrategyDocument } {
      const seen: { opened?: StrategyDocument } = {};
      vi.spyOn(TestBed.inject(ModalController), 'create').mockImplementation((async (options: {
        componentProps: { initialDocument: () => StrategyDocument };
      }) => {
        seen.opened = options.componentProps.initialDocument();
        return {
          present: async () => {},
          onDidDismiss: async () => ({ data: returned, role: returned ? 'confirm' : 'cancel' }),
        };
      }) as never);
      return seen;
    }

    const libraryDocument = (block: StrategyDocument['block']): StrategyDocument => ({
      id: 'st_lib',
      name: 'From the library',
      block,
      createdAt: 1,
      updatedAt: 1,
      schemaVersion: 2,
    });

    // Le formulaire est ce qui s'enregistre : le builder doit s'ouvrir sur ce qu'il montre, pas sur
    // l'état du document au moment où la paire a été ouverte.
    it('opens the builder on the switches and exit behaviour the form shows', async () => {
      mount(sidedPair());
      component.form.patchValue({ longActive: false, exitBehavior: 'NEVER' });
      const seen = builderReturning(null);

      await component.editRules();

      expect(seen.opened?.block.exitBehavior).toBe('NEVER');
      expect(seen.opened?.block.long?.signals?.enabled).toBe(false);
    });

    // Depuis le schéma 2, ils font partie de la stratégie : le formulaire qui les enregistre doit
    // montrer ceux du document qu'on vient d'éditer.
    it('takes the switches and exit behaviour of the document the builder returns', async () => {
      mount(sidedPair());
      builderReturning(
        libraryDocument({
          exitBehavior: 'NEVER',
          long: { signals: { enabled: false, entry: ABOVE_100 } },
          short: { signals: { enabled: true, entry: ABOVE_100 } },
        }),
      );

      await component.editRules();

      expect(component.form.getRawValue()).toMatchObject({
        exitBehavior: 'NEVER',
        longActive: false,
        shortActive: true,
      });
      const pair = await saved();
      expect(pair.strategy?.long?.signals?.enabled).toBe(false);
      expect(pair.strategy?.exitBehavior).toBe('NEVER');
    });

    // Depuis l'étape 4b, le builder édite les protections : il doit s'ouvrir sur celles de la
    // paire, sans quoi il rendrait — et ferait écrire — celles d'un autre document.
    it('opens the builder on the latents and protections of the pair', async () => {
      mount(sidedPair());
      const seen = builderReturning(null);

      await component.editRules();

      expect(seen.opened?.block.long?.latent).toEqual([LATENT]);
      expect(seen.opened?.block.long?.protective).toEqual([STOP]);
      expect(seen.opened?.block.short?.protective).toEqual([
        { ...STOP, distance: { unit: 'ATR', value: 3 } },
      ]);
    });

    it('opens the builder on the pair protections even after picking another document', async () => {
      mount(sidedPair());
      component.ruleDocument.set(
        libraryDocument({
          exitBehavior: 'NEVER',
          long: { signals: { enabled: true, entry: ABOVE_100 }, protective: [] },
        }),
      );
      const seen = builderReturning(null);

      await component.editRules();

      expect(seen.opened?.block.long?.protective).toEqual([STOP]);
    });

    // Ce que le builder rend fait foi : il s'est ouvert sur les protections de la paire, et
    // l'utilisateur vient de les éditer.
    it('takes the protections the builder returns', async () => {
      mount(sidedPair());
      builderReturning(
        libraryDocument({
          exitBehavior: 'EXIT_ON_PROFIT_ONLY',
          long: { signals: { enabled: true, entry: ABOVE_100 }, protective: [] },
        }),
      );

      await component.editRules();
      const pair = await saved();

      expect(pair.strategy?.long?.protective).toEqual([]);
      expect(pair.strategy?.short).toBeUndefined();
    });

    // Un document choisi dans la bibliothèque, lui, ne remplace pas en silence les SL et TP de la
    // paire : la modale Protective reste leur éditeur jusqu'à l'étape 4d.
    it('keeps the pair protections over those of a document picked without the builder', async () => {
      mount(sidedPair());
      component.ruleDocument.set(
        libraryDocument({
          exitBehavior: 'EXIT_ON_PROFIT_ONLY',
          long: { signals: { enabled: true, entry: ABOVE_100 }, protective: [] },
        }),
      );

      const pair = await saved();

      expect(pair.strategy?.long?.protective).toEqual([STOP]);
    });

    // La garde sans règles : elle agit par ses protections seules.
    it('saves a guard with no rule at all, protected by what the builder returns', async () => {
      mount(sidedPair());
      builderReturning(
        libraryDocument({ exitBehavior: 'EXIT_ON_PROFIT_ONLY', long: { protective: [STOP] } }),
      );

      await component.editRules();

      expect(component.isValid()).toBe(true);
      // « No rule yet » seul faisait lire la garde comme une stratégie vide.
      expect(component.rulesSummary()).toBe('No rule · Protections: Long 1 SL');
      const pair = await saved();
      expect(pair.strategy?.long).toEqual({ protective: [STOP] });
    });

    // `NOTHING_CAN_ACT`, dit avant le bot : rien n'ouvre ni ne protège.
    it('refuses rules that are all off on a pair with nothing else', () => {
      const bare = sidedPair();
      bare.strategy = {
        name: 'Breakout',
        shortname: 'advanced-rules',
        exitBehavior: 'STRATEGY_SIGNAL',
        long: { signals: { enabled: true, entry: ABOVE_100 } },
      };
      mount(bare);
      expect(component.isValid()).toBe(true);

      component.form.patchValue({ longActive: false });

      expect(component.isValid()).toBe(false);
    });
  });
});
