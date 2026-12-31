import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { TradingPair } from '@models/user.interface';
import { AvailableCapitalService } from '@services/available-capital.service';
import { BotService } from '@services/bot.service';
import { HyperliquidMarketService } from '@services/hyperliquid-market.service';
import { AlertController, ModalController } from '@ionic/angular/standalone';
import type {
  ExchangesMetaResponse,
  LatentOrderEntry,
  LogicalGroup,
  PairDocument,
  PairProvenance,
  ProtectiveOrderEntry,
  StrategyMeta,
} from '@syldel/trading-shared-types';
import type { AvailableCapital } from '@utils/available-capital.utils';
import { NEVER, of, Subject, throwError, type Observable } from 'rxjs';
import {
  documentRules,
  toStrategyDocument,
  type StrategyDocument,
} from '../../../strategies/models/strategy-document.model';
import { FakeLibrary } from '@shared/testing/fake-library';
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
  // Les trois comportements que le bot sert, recopiés de `EXIT_BEHAVIORS` dans
  // `nest-trading-bot/src/exchanges/exchanges.service.ts`. Ce double a longtemps servi une valeur
  // `NO_ALGO_EXIT` que le bot n'a jamais connue : « No Algo Exit » est le libellé de `NEVER`.
  globalOptions: {
    exitBehaviors: [
      { label: 'Pure Strategy Signal', value: 'STRATEGY_SIGNAL', description: '' },
      { label: 'Exit on Profit Only', value: 'EXIT_ON_PROFIT_ONLY', description: '' },
      { label: 'No Algo Exit', value: 'NEVER', description: '' },
    ],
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
      exitBehavior: 'NEVER',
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
        ...new FakeLibrary().providers,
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
            getAvailableCapital: () =>
              of({ status: 'ok', asset: 'USDC', amount: 1000, total: 1000 }),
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
    });
    // Le comportement de sortie appartient à la stratégie depuis 0.36.0, et ne s'édite plus que dans
    // le builder (4d) : il voyage dans la copie, pas dans le formulaire.
    expect(component.strategyCopy()?.block.exitBehavior).toBe('NEVER');
  });

  // Lire `value()` d'une `resource` en échec lève une exception : la fiche ne s'affichait plus, et l'on ne
  // pouvait plus désactiver une paire depuis elle quand Hyperliquid ne répondait pas.
  it('still opens, and accuses no market, when the markets cannot be read', async () => {
    vi.spyOn(TestBed.inject(HyperliquidMarketService), 'getPerpDexs').mockReturnValue(
      throwError(() => new Error('unreachable')),
    );
    mount(pair());
    await vi.waitFor(() => expect(component['marketMeta'].status()).toBe('error'));

    expect(() => fixture.detectChanges()).not.toThrow();
    expect(component.marketStatus()).toBe('unverified');
    expect(component.showDeadMarket()).toBe(false);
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
    expect(component.strategyCopy()?.name).toBe('Stored');

    // L'utilisateur en choisit une autre dans sa bibliothèque.
    component.strategyCopy.set({
      id: 'st_picked',
      name: 'Picked',
      block: { exitBehavior: 'STRATEGY_SIGNAL' },
      createdAt: 1,
      updatedAt: 1,
      schemaVersion: 1,
    });

    component.ngOnInit();

    expect(component.strategyCopy()?.name).toBe('Picked');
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

    expect(component.strategyCopy()?.name).toBe('Breakout');
    expect(documentRules(component.strategyCopy()!)).toEqual({
      long: { entry: { type: 'logical', operator: 'AND', conditions: [] } },
    });
  });

  it('leaves an empty form when no pair is being edited', () => {
    mount(undefined);

    expect(component.form.getRawValue().pairName).toBe('');
    expect(component.strategyCopy()).toBeNull();
  });
});

/**
 * La somme que vaut le ratio. Elle existait, mais ne s'affichait jamais à l'édition d'une paire :
 * le chargement attendait que l'exchange **et** la paire changent (relevé le 2026-12-12).
 */
describe('TradingPairModalComponent — what the ratio is worth', () => {
  let fixture: ComponentFixture<TradingPairModalComponent>;
  let component: TradingPairModalComponent;
  /** Les réponses en attente, par marché : le test choisit quand, et dans quel ordre. */
  let replies: Map<string, Subject<AvailableCapital>>;
  let asked: string[];

  /** Le délai de saisie que la modale laisse passer avant de demander. */
  const DEBOUNCE_MS = 200;

  function mount(edited?: TradingPair): void {
    fixture = TestBed.createComponent(TradingPairModalComponent);
    component = fixture.componentInstance;
    if (edited) {
      fixture.componentRef.setInput('editPair', edited);
      fixture.componentRef.setInput('editExchangeKey', 'hyperliquid');
    }
    fixture.detectChanges();
    vi.advanceTimersByTime(DEBOUNCE_MS);
    fixture.detectChanges();
  }

  /** Comme le service : une valeur, puis la fin. */
  function reply(pairName: string, capital: AvailableCapital): void {
    const pending = replies.get(pairName)!;
    pending.next(capital);
    pending.complete();
    fixture.detectChanges();
  }

  function shown(selector: string): string | null {
    const element = (fixture.nativeElement as HTMLElement).querySelector(selector);
    return element?.textContent?.trim() ?? null;
  }

  beforeEach(() => {
    vi.useFakeTimers();
    replies = new Map();
    asked = [];
    TestBed.configureTestingModule({
      imports: [TradingPairModalComponent],
      providers: [
        ...new FakeLibrary().providers,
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
            getAvailableCapital: (pairName: string) => {
              asked.push(pairName);
              const pending = new Subject<AvailableCapital>();
              replies.set(pairName, pending);
              return pending;
            },
          },
        },
      ],
    });
  });

  afterEach(() => vi.useRealTimers());

  it('shows the amount as soon as an existing pair is opened, with nothing touched', () => {
    mount(pair({ ratio: 20 }));
    expect(asked).toEqual(['SOL']);

    reply('SOL', { status: 'ok', asset: 'USDC', amount: 300, total: 300 });

    expect(shown('.ratio__usd')).toBe('≈ $60.00');
    expect(shown('.ratio__minimum')).toBeNull();
  });

  it('follows the ratio without asking for the capital again', () => {
    mount(pair({ ratio: 20 }));
    reply('SOL', { status: 'ok', asset: 'USDC', amount: 300, total: 300 });

    component.adjustRatio(5);
    vi.advanceTimersByTime(DEBOUNCE_MS);
    fixture.detectChanges();

    expect(shown('.ratio__usd')).toBe('≈ $75.00');
    expect(asked).toEqual(['SOL']);
  });

  // Le cas relevé : 10 % de 21,38 $. La paire était activée et rien ne pouvait s'ouvrir.
  it('warns that the bot could open nothing with such an amount', () => {
    mount(pair({ ratio: 10 }));
    reply('SOL', { status: 'ok', asset: 'USDC', amount: 21.37864982, total: 21.37864982 });

    expect(shown('.ratio__usd')).toBe('≈ $2.14');
    expect(shown('.ratio__minimum')).toContain('would be refused');
  });

  it('says why when the capital cannot be read, instead of an amount', () => {
    mount(pair());
    reply('SOL', { status: 'unavailable' });

    expect(shown('.ratio__usd')).toBe('Capital unavailable — the gateway could not be reached');
    expect(shown('.ratio__minimum')).toBeNull();
  });

  it('asks nothing while a new pair has no market yet', () => {
    mount();

    expect(asked).toEqual([]);
    expect(component.isLoadingCapital()).toBe(false);
  });

  // Les marchés n'ont pas tous le même collatéral : la réponse du premier, arrivée en dernier, ne
  // doit pas s'afficher sous le second.
  it('ignores the capital of a market left in the meantime', () => {
    mount(pair({ ratio: 20 }));
    component.form.patchValue({ pairName: 'BTC' });
    vi.advanceTimersByTime(DEBOUNCE_MS);
    expect(asked).toEqual(['SOL', 'BTC']);

    reply('BTC', { status: 'ok', asset: 'USDC', amount: 500, total: 500 });
    reply('SOL', { status: 'ok', asset: 'USDC', amount: 300, total: 300 });

    expect(shown('.ratio__usd')).toBe('≈ $100.00');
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

  /** Les messages à l'écran, avec leur ton : gris s'il manque un choix, rouge si la paire ne tourne pas. */
  const notices = () => {
    fixture.detectChanges();
    const host = fixture.nativeElement as HTMLElement;
    return [...host.querySelectorAll('app-notice')].map((el) => ({
      tone: el.getAttribute('data-tone'),
      text: el.textContent?.replace(/\s+/g, ' ').trim(),
    }));
  };

  function mount(edited: TradingPair | undefined, metadata = of(META)): void {
    TestBed.configureTestingModule({
      imports: [TradingPairModalComponent],
      providers: [
        ...new FakeLibrary().providers,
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
            getAvailableCapital: () =>
              of({ status: 'ok', asset: 'USDC', amount: 1000, total: 1000 }),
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
    expect(notices()).toEqual([
      { tone: 'danger', text: expect.stringContaining('It is skipped on every cycle') as string },
    ]);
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
      exitBehaviors: META.globalOptions.exitBehaviors,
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
        ...new FakeLibrary().providers,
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
            getAvailableCapital: () =>
              of({ status: 'ok', asset: 'USDC', amount: 1000, total: 1000 }),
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
    expect(component.strategyCopy()?.name).toBe('Breakout');
  });

  it('announces an exchange the bot declares nothing for', () => {
    // Un sélecteur vide sans un mot serait indiscernable d'un chargement ou
    // d'un bug d'affichage.
    mount(undefined);
    component.form.patchValue({ exchangeKey: 'kraken' });

    expect(component.filteredStrategies()).toEqual([]);
    expect(component.undeclaredExchange()).toBe('kraken');
    expect(component.showUndeclaredExchange()).toBe(true);
    // Gris : le message n'accuse pas la paire, il dit qu'il n'y a rien à choisir.
    fixture.detectChanges();
    const notice = (fixture.nativeElement as HTMLElement).querySelector('app-notice');
    expect(notice?.getAttribute('data-tone')).toBe('info');
    expect(notice?.textContent).toContain('No strategy for “Kraken”');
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
    expect(text()).toContain('Pick a strategy above');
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
 * chaque côté.
 *
 * Depuis l'étape 4d, tout ce bloc vit dans la **copie** de la paire
 * (`strategyCopy`), que seul le builder édite : le formulaire n'en porte plus
 * aucun réglage. Ce qui est gardé ici, c'est qu'il l'écrive sans rien en
 * perdre, que le builder s'ouvre sur elle, et qu'un document de la
 * bibliothèque ne la remplace pas sans le dire.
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

  let library: FakeLibrary;
  beforeEach(() => {
    library = new FakeLibrary();
  });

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
        ...library.providers,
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
            getAvailableCapital: () =>
              of({ status: 'ok', asset: 'USDC', amount: 1000, total: 1000 }),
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
  async function saved(): Promise<PairDocument> {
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

  // Éteindre un côté ne doit pas effacer ses règles : on les rallume plus tard. L'interrupteur vit
  // dans le builder depuis 4d ; le formulaire doit seulement ne rien perdre en ré-enregistrant.
  it('keeps a side switched off, its rules kept, when the pair is saved again', async () => {
    const off = sidedPair();
    off.strategy!.long!.signals!.enabled = false;
    mount(off);

    const pair = await saved();

    expect(pair.strategy?.long?.signals).toEqual({ enabled: false, entry: ABOVE_100 });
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
    component.strategyCopy.set(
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

  describe('a coded strategy', () => {
    /** Oracle Flow, codée : aucun signal, mais un stop long et un latent, édités dans le builder. */
    const codedPair = (): TradingPair => ({
      ...sidedPair(),
      strategy: {
        name: 'Oracle Flow Reversion',
        shortname: 'oracle-flow-reversion',
        exitBehavior: 'NEVER',
        long: { latent: [LATENT], protective: [STOP] },
      },
    });

    it('carries its latents and protections over', async () => {
      mount(codedPair());

      const pair = await saved();

      expect(pair.strategy).toMatchObject({
        shortname: 'oracle-flow-reversion',
        exitBehavior: 'NEVER',
        long: { latent: [LATENT], protective: [STOP] },
      });
    });

    // `SIGNALS_ON_CODED_STRATEGY` : des règles reprises d'une stratégie à règles choisie avant ne
    // partent pas avec une stratégie codée — mais latents et protections, eux, restent la paire.
    it('drops the signals left from a rule strategy, and keeps the orders', async () => {
      mount(sidedPair());

      component.form.patchValue({ strategy: ORACLE_FLOW });
      const pair = await saved();

      expect(pair.strategy?.shortname).toBe('oracle-flow-reversion');
      expect(pair.strategy?.long).toEqual({ latent: [LATENT], protective: [STOP] });
    });

    // Avant 4d, seule une stratégie à règles passait par le verdict du bot. Une stratégie codée
    // porte désormais elle aussi un bloc édité ici : ses protections se jugent avant d'être écrites.
    it('asks the bot before saving it, and stays open on a refusal', async () => {
      mount(codedPair());
      const validate = vi.spyOn(TestBed.inject(BotService), 'validateStrategy').mockReturnValue(
        of({
          valid: false,
          issues: [
            {
              code: 'MISSING_ANCHOR',
              path: 'strategy.long.protective[0].anchor',
              message: 'Missing anchor.',
            },
          ],
        }) as never,
      );

      await component.submit();

      expect(validate).toHaveBeenCalledWith(
        expect.objectContaining({ shortname: 'oracle-flow-reversion' }),
      );
      expect(modalCtrl.dismissed).toHaveLength(0);
      expect(component.serverIssues().map((issue) => issue.code)).toEqual(['MISSING_ANCHOR']);

      fixture.detectChanges();
      const refusal = (fixture.nativeElement as HTMLElement).querySelector('.server-issues');
      expect(refusal?.getAttribute('data-tone')).toBe('danger');
      expect(refusal?.textContent).toContain('Missing anchor.');
    });
  });

  describe('editing the strategy in the builder (step 4d)', () => {
    interface BuilderProps {
      initialDocument: () => StrategyDocument;
      branches: () => readonly { id: string }[];
      pairCopy: () => { pairName: string; envelope: { shortname: string; name: string } };
    }

    /** Le builder ouvert depuis la paire : rend ce qu'il a reçu, et ce qu'il renverra. */
    function builderReturning(returned: StrategyDocument | null): { props?: BuilderProps } {
      const seen: { props?: BuilderProps } = {};
      vi.spyOn(TestBed.inject(ModalController), 'create').mockImplementation((async (options: {
        componentProps: BuilderProps;
      }) => {
        seen.props = options.componentProps;
        return {
          present: async () => {},
          onDidDismiss: async () => ({ data: returned, role: returned ? 'confirm' : 'cancel' }),
        };
      }) as never);
      return seen;
    }

    const returnedDocument = (block: StrategyDocument['block']): StrategyDocument => ({
      id: 'st_copy',
      name: 'Breakout',
      block,
      createdAt: 1,
      updatedAt: 1,
      schemaVersion: 2,
    });

    // Le builder doit s'ouvrir sur la paire entière : il rend ce bloc, et c'est lui qui s'écrit.
    it('opens the builder on the whole block of the pair', async () => {
      mount(sidedPair());
      const seen = builderReturning(null);

      await component.editStrategy();

      const block = seen.props!.initialDocument().block;
      expect(block.exitBehavior).toBe('EXIT_ON_PROFIT_ONLY');
      expect(block.long?.signals).toEqual({ enabled: true, entry: ABOVE_100 });
      expect(block.long?.latent).toEqual([LATENT]);
      expect(block.short?.protective).toEqual(sidedPair().strategy?.short?.protective);
    });

    // Sans `pairCopy`, le builder rangerait la copie dans la bibliothèque — ce que 4d a retiré.
    it('opens it as the copy of this pair, judged under the strategy picked', async () => {
      mount(sidedPair());
      const seen = builderReturning(null);

      await component.editStrategy();

      expect(seen.props!.pairCopy()).toMatchObject({
        pairName: 'SOL',
        envelope: { shortname: 'advanced-rules', name: 'Advanced Logical Rules' },
      });
      expect(seen.props!.branches().map((branch) => branch.id)).toEqual([
        'long.entry',
        'long.exit',
      ]);
    });

    // Une stratégie codée n'a ni branches ni signaux : le builder ne montre que ses latents et
    // protections — et rien qui ne partirait pas.
    it('opens a coded strategy with no branch and no signal', async () => {
      mount(sidedPair());
      component.form.patchValue({ strategy: ORACLE_FLOW });
      const seen = builderReturning(null);

      await component.editStrategy();

      expect(seen.props!.branches()).toEqual([]);
      expect(seen.props!.initialDocument().block.long).toEqual({
        latent: [LATENT],
        protective: [STOP],
      });
    });

    // Le côté long éteint, son stop retiré, un stop court ajouté : ce que le builder rend fait foi.
    it('takes the block the builder returns, and saves it', async () => {
      mount(sidedPair());
      builderReturning(
        returnedDocument({
          exitBehavior: 'NEVER',
          long: { signals: { enabled: false, entry: ABOVE_100 }, protective: [] },
          short: { protective: [STOP] },
        }),
      );

      await component.editStrategy();
      const pair = await saved();

      expect(pair.strategy?.exitBehavior).toBe('NEVER');
      expect(pair.strategy?.long).toEqual({
        signals: { enabled: false, entry: ABOVE_100 },
        protective: [],
      });
      expect(pair.strategy?.short).toEqual({ protective: [STOP] });
    });

    it('changes nothing when the builder is dismissed', async () => {
      mount(sidedPair());
      const before = component.strategyCopy();
      builderReturning(null);

      await component.editStrategy();

      expect(component.strategyCopy()).toBe(before);
    });

    // La garde sans règles : elle agit par ses protections seules.
    it('saves a guard with no rule at all, protected by what the builder returns', async () => {
      mount(sidedPair());
      builderReturning(returnedDocument({ exitBehavior: 'NEVER', long: { protective: [STOP] } }));

      await component.editStrategy();

      expect(component.isValid()).toBe(true);
      // « No rule yet » seul faisait lire la garde comme une stratégie vide.
      expect(component.strategySummary()).toEqual([
        'No rule',
        'Exit: No Algo Exit',
        'Protections: Long 1 SL',
      ]);
      const pair = await saved();
      expect(pair.strategy?.long).toEqual({ protective: [STOP] });
    });

    // `NOTHING_CAN_ACT`, dit avant le bot : rien n'ouvre ni ne protège.
    it('refuses rules that are all off on a pair with nothing else', async () => {
      const bare = sidedPair();
      bare.strategy = {
        name: 'Breakout',
        shortname: 'advanced-rules',
        exitBehavior: 'STRATEGY_SIGNAL',
        long: { signals: { enabled: true, entry: ABOVE_100 } },
      };
      mount(bare);
      expect(component.isValid()).toBe(true);
      builderReturning(
        returnedDocument({
          exitBehavior: 'STRATEGY_SIGNAL',
          long: { signals: { enabled: false, entry: ABOVE_100 } },
        }),
      );

      await component.editStrategy();

      expect(component.isValid()).toBe(false);
    });
  });

  describe('the summary of the strategy', () => {
    it('names the branches, the exit, the latents and the protections', () => {
      mount(sidedPair());

      expect(component.strategySummary()).toEqual([
        'Long Entry Rules',
        'Exit: Exit on Profit Only',
        'Latent entries: Long 1',
        'Protections: Long 1 SL · Short 1 SL',
      ]);
    });

    // Les interrupteurs ont quitté le formulaire : sans cette ligne, un côté éteint se lirait comme
    // une règle qui décide.
    it('says a side is switched off', () => {
      const off = sidedPair();
      off.strategy!.long!.signals!.enabled = false;
      mount(off);

      expect(component.strategySummary()[1]).toBe('Long rules off');
    });

    it('names no branch for a coded strategy', () => {
      mount({
        ...sidedPair(),
        strategy: {
          name: 'Oracle Flow Reversion',
          shortname: 'oracle-flow-reversion',
          exitBehavior: 'NEVER',
          long: { protective: [STOP] },
        },
      });

      expect(component.strategySummary()).toEqual(['Exit: No Algo Exit', 'Protections: Long 1 SL']);
    });
  });

  describe('picking a library document', () => {
    let alerts: { role: string; asked: number; header?: string };

    const libraryDocument = (block: StrategyDocument['block']): StrategyDocument => ({
      id: 'st_lib',
      name: 'From the library',
      block,
      createdAt: 1,
      updatedAt: 1,
      schemaVersion: 2,
    });

    /**
     * Le sélecteur rend `document`, rangé sur le compte à la version `base`, et l'alerte de
     * remplacement répond `role`.
     */
    function picking(document: StrategyDocument, role: 'confirm' | 'cancel', base = 4): void {
      library.stored(document, base);
      vi.spyOn(TestBed.inject(ModalController), 'create').mockResolvedValue({
        present: async () => {},
        onDidDismiss: async () => ({ data: [document.id], role: 'confirm' }),
      } as never);
      alerts = { role, asked: 0 };
      vi.spyOn(TestBed.inject(AlertController), 'create').mockImplementation((async (options: {
        header: string;
      }) => {
        alerts.asked++;
        alerts.header = options.header;
        return { present: async () => {}, onDidDismiss: async () => ({ role: alerts.role }) };
      }) as never);
    }

    // Décision 1 de 4d : le document vient entier. Garder les ordres de la paire sous d'autres règles
    // ferait un mélange que rien n'a backtesté.
    it('takes the whole block of the document', async () => {
      const guarded = libraryDocument({
        exitBehavior: 'NEVER',
        long: { signals: { enabled: true, entry: ABOVE_100 }, protective: [STOP] },
      });
      mount(sidedPair());
      picking(guarded, 'confirm');

      await component.pickRules();
      const pair = await saved();

      expect(pair.strategy?.exitBehavior).toBe('NEVER');
      expect(pair.strategy?.long).toEqual(guarded.block.long);
      expect(pair.strategy?.short).toBeUndefined();
    });

    // Des SL et TP qui disparaissent ne se découvrent pas après l'enregistrement.
    it('asks before replacing the latents and protections of the pair', async () => {
      mount(sidedPair());
      picking(libraryDocument({ exitBehavior: 'STRATEGY_SIGNAL' }), 'cancel');
      const before = component.strategyCopy();

      await component.pickRules();

      expect(alerts.asked).toBe(1);
      expect(component.strategyCopy()).toBe(before);
    });

    // Un document sans ordre ne remplace rien, il retire : « brings its own » sur un brouillon vide
    // cachait que la paire allait perdre ses SL et TP (vu dans le navigateur le 2026-11-27).
    it('says the orders of the pair would be removed by a document that has none', async () => {
      mount(sidedPair());
      picking(libraryDocument({ exitBehavior: 'STRATEGY_SIGNAL' }), 'confirm');

      await component.pickRules();

      expect(alerts.header).toBe('Remove latent entries and protections?');
      expect(component.strategyCopy()?.block.long?.protective).toBeUndefined();
    });

    it('says they would be replaced by a document that brings its own', async () => {
      mount(sidedPair());
      picking(
        libraryDocument({ exitBehavior: 'STRATEGY_SIGNAL', short: { protective: [STOP] } }),
        'cancel',
      );

      await component.pickRules();

      expect(alerts.header).toBe('Replace latent entries and protections?');
    });

    it('asks nothing when the pair has no latent and no protection', async () => {
      mount({
        ...sidedPair(),
        strategy: {
          name: 'Breakout',
          shortname: 'advanced-rules',
          exitBehavior: 'STRATEGY_SIGNAL',
          long: { signals: { enabled: true, entry: ABOVE_100 } },
        },
      });
      const document = libraryDocument({
        exitBehavior: 'STRATEGY_SIGNAL',
        short: { protective: [STOP] },
      });
      picking(document, 'cancel');

      await component.pickRules();

      expect(alerts.asked).toBe(0);
      expect(component.strategyCopy()).toBe(document);
    });

    // Le même ordre ailleurs que dans la paire n'est pas un remplacement : la question serait du bruit.
    it('asks nothing when the document carries the same orders', async () => {
      mount(sidedPair());
      const same = libraryDocument({
        exitBehavior: 'STRATEGY_SIGNAL',
        long: { latent: [LATENT], protective: [STOP] },
        short: sidedPair().strategy!.short,
      });
      picking(same, 'cancel');

      await component.pickRules();

      expect(alerts.asked).toBe(0);
      expect(component.strategyCopy()).toBe(same);
    });
  });

  // Étape 5c2 : la paire garde sa copie, et dit de quel document, à quelle version du compte.
  describe('the provenance of the copy', () => {
    const PROVENANCE: PairProvenance = {
      strategyId: 'st_lib',
      version: 4,
      name: 'From the library',
    };

    const libraryDocument = (block: StrategyDocument['block']): StrategyDocument => ({
      id: 'st_lib',
      name: 'From the library',
      block,
      createdAt: 1,
      updatedAt: 1,
      schemaVersion: 2,
    });

    const RULES = libraryDocument({
      exitBehavior: 'STRATEGY_SIGNAL',
      long: { signals: { enabled: true, entry: ABOVE_100 }, latent: [LATENT], protective: [STOP] },
    });

    /** Le sélecteur rend le document `st_lib` ; toute alerte est acceptée. */
    function choosing(): void {
      vi.spyOn(TestBed.inject(ModalController), 'create').mockResolvedValue({
        present: async () => {},
        onDidDismiss: async () => ({ data: ['st_lib'], role: 'confirm' }),
      } as never);
      vi.spyOn(TestBed.inject(AlertController), 'create').mockResolvedValue({
        present: async () => {},
        onDidDismiss: async () => ({ role: 'confirm' }),
      } as never);
    }

    it('links the pair to the document, at the version the account holds', async () => {
      mount(sidedPair());
      library.stored(RULES, 4);
      choosing();

      await component.pickRules();

      expect(component.provenance()).toEqual(PROVENANCE);
      expect((await saved()).provenance).toEqual(PROVENANCE);
    });

    // Un autre appareil a pu changer le document : la version du compte, contenu compris, devient
    // la copie — jamais un contenu d'ici sous le numéro d'une autre version.
    it('syncs before linking, and takes the content the account holds', async () => {
      mount(sidedPair());
      library.stored(RULES, 4);
      const v5 = libraryDocument({ exitBehavior: 'NEVER', long: RULES.block.long });
      library.onSync = (fake) => fake.stored(v5, 5);
      choosing();

      await component.pickRules();

      expect(library.syncs).toBe(1);
      expect(component.strategyCopy()).toBe(v5);
      expect(component.provenance()).toEqual({ ...PROVENANCE, version: 5 });
    });

    it('takes the copy without a link when the document has changes not on the account, and says so', async () => {
      mount(sidedPair());
      library.stored(RULES, 4);
      library.state.update((state) => ({
        ...state,
        entries: state.entries.map((entry) => ({ ...entry, pending: 'write' as const })),
      }));
      choosing();

      await component.pickRules();

      expect(component.strategyCopy()).toBe(RULES);
      expect(component.provenance()).toBeNull();
      expect(component.unlinkedPick()).toBe('From the library');
      fixture.detectChanges();
      const host = fixture.nativeElement as HTMLElement;
      expect(host.querySelector('app-notice[data-tone="warning"]')?.textContent).toContain(
        '“From the library” has changes not on your account yet',
      );
      expect('provenance' in (await saved())).toBe(false);
    });

    it('changes nothing when the document left the library during the sync', async () => {
      mount(sidedPair());
      library.stored(RULES, 4);
      library.onSync = (fake) => fake.state.update((state) => ({ ...state, entries: [] }));
      choosing();
      const before = component.strategyCopy();

      await component.pickRules();

      expect(component.strategyCopy()).toBe(before);
      expect(component.provenance()).toBeNull();
    });

    // La carte dira « edited since » : la copie a bougé, son origine non.
    it('keeps the provenance of the pair when its copy is edited', async () => {
      mount({ ...sidedPair(), provenance: PROVENANCE } as TradingPair);
      component.strategyCopy.set(libraryDocument({ ...RULES.block, exitBehavior: 'NEVER' }));

      expect((await saved()).provenance).toEqual(PROVENANCE);
    });

    // Une stratégie codée n'emporte rien des règles du document.
    it('drops the provenance when a coded strategy is chosen instead', async () => {
      mount({ ...sidedPair(), provenance: PROVENANCE } as TradingPair);
      component.form.controls.strategy.setValue(ORACLE_FLOW);

      expect('provenance' in (await saved())).toBe(false);
    });
  });
});
