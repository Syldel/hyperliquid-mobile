import { ComponentFixture, TestBed } from '@angular/core/testing';
import { HyperliquidMarketService } from '@services/hyperliquid-market.service';
import { of, throwError } from 'rxjs';
import { MarketPickerModalComponent } from './market-picker-modal.component';

/**
 * Ce que ce spec garde n'est pas le calcul — `market-source.util.spec.ts` s'en
 * charge — mais le **câblage**, parce que c'est là qu'était le défaut :
 * `trading-pair-modal` passait bien l'exchange choisi en `componentProps`, et
 * le composant ne déclarait aucune entrée pour le recevoir. Il listait donc
 * les marchés Hyperliquid pour n'importe quel exchange, sans un mot.
 *
 * Éprouvé sur le code cassé : en retirant l'entrée `exchangeKey` (ou le garde
 * de `ngOnInit`), les deux premiers tests tombent — le service est appelé et
 * `refusal()` rend `null`.
 *
 * Le double compte ses appels plutôt que de rendre des marchés : la question
 * posée est « a-t-on interrogé Hyperliquid ? », et un exchange qu'on ne sait
 * pas servir ne doit produire aucun aller-retour.
 */
describe('MarketPickerModalComponent exchange scoping', () => {
  let fixture: ComponentFixture<MarketPickerModalComponent>;
  let calls: number;

  function mount(exchangeKey: string | undefined): MarketPickerModalComponent {
    fixture = TestBed.createComponent(MarketPickerModalComponent);
    fixture.componentRef.setInput('exchangeKey', exchangeKey);
    fixture.detectChanges();
    return fixture.componentInstance;
  }

  beforeEach(() => {
    calls = 0;
    const count =
      <T>(value: T) =>
      () => {
        calls++;
        return of(value);
      };

    TestBed.configureTestingModule({
      imports: [MarketPickerModalComponent],
      providers: [
        {
          provide: HyperliquidMarketService,
          useValue: {
            getAllPerpMetas: count([{ universe: [{ name: 'BTC' }] }]),
            getSpotNames: count(['PURR/USDC']),
          },
        },
      ],
    });
  });

  it('asks Hyperliquid for markets when the pair is on hyperliquid', () => {
    const component = mount('hyperliquid');

    expect(calls).toBeGreaterThan(0);
    expect(component.refusal()).toBeNull();
  });

  it('never fetches hyperliquid markets for another exchange', () => {
    const component = mount('binance');

    // Le cœur du défaut : la modale affichait BTC, ETH, SOL… pour binance.
    expect(calls).toBe(0);
    expect(component.refusal()).toContain('binance');
    expect(component.filteredMarkets()).toEqual([]);
  });

  it('refuses instead of assuming an exchange when the caller passes none', () => {
    const component = mount(undefined);

    expect(calls).toBe(0);
    expect(component.refusal()).not.toBeNull();
  });

  /**
   * L'onglet de départ suit ce que `hlMarketKind` dit du marché déjà choisi. `includes('/')` ne voyait pas
   * `@107`, la forme de presque toutes les paires spot (333 sur 334, mesuré le 2026-10-19) : la modale
   * s'ouvrait alors sur les perps, loin du marché affiché.
   */
  describe('the tab it opens on, for a market already chosen', () => {
    function mountOn(initial: string): MarketPickerModalComponent {
      fixture = TestBed.createComponent(MarketPickerModalComponent);
      fixture.componentRef.setInput('exchangeKey', 'hyperliquid');
      fixture.componentRef.setInput('initialValue', initial);
      fixture.detectChanges();
      return fixture.componentInstance;
    }

    it.each(['@107', '@1', 'PURR/USDC', 'HYPE/USDC'])('opens %s on the spot tab', (initial) => {
      expect(mountOn(initial).marketType()).toBe('spot');
    });

    it.each(['xyz:MU', 'vntl:ROBOT'])('opens the builder perp %s on the HIP-3 tab', (initial) => {
      expect(mountOn(initial).marketType()).toBe('hip3');
    });

    it.each(['BTC', 'ETH', 'kPEPE'])('keeps the perp tab for %s', (initial) => {
      expect(mountOn(initial).marketType()).toBe('perp');
    });

    it('keeps the default tab for a name no rule classifies, rather than guessing one', () => {
      expect(mountOn(':BTC').marketType()).toBe('perp');
    });
  });

  it('refuses to return a market it never should have listed', () => {
    // Défense en profondeur : même si un template laissait passer un clic, un
    // marché Hyperliquid ne doit pas être écrit sur une paire d'un autre
    // exchange — le bot ne l'exécuterait pas.
    const component = mount('binance');
    const dismiss = vi.spyOn(component['modalCtrl'], 'dismiss');

    component.select('BTC');

    expect(dismiss).not.toHaveBeenCalled();
  });

  /**
   * Formes recopiées de `allPerpMetas` mesuré le 2026-11-22 : `vntl` y avait
   * 15 marchés sur 15 délistés, `mkts` 1 vivant sur 24.
   */
  describe('the HIP-3 dexes it offers', () => {
    const allPerpMetas = [
      { universe: [{ name: 'BTC' }, { name: 'MATIC', isDelisted: true }] },
      { universe: [{ name: 'xyz:MU' }] },
      { universe: [{ name: 'vntl:ROBOT', isDelisted: true }] },
      { universe: [{ name: 'mkts:US500', isDelisted: true }, { name: 'mkts:GOLD' }] },
    ];

    function mountWith(
      getAllPerpMetas: () => unknown,
      initial?: string,
    ): MarketPickerModalComponent {
      TestBed.overrideProvider(HyperliquidMarketService, {
        useValue: { getAllPerpMetas, getSpotNames: () => of([]) },
      });
      fixture = TestBed.createComponent(MarketPickerModalComponent);
      fixture.componentRef.setInput('exchangeKey', 'hyperliquid');
      if (initial) fixture.componentRef.setInput('initialValue', initial);
      fixture.detectChanges();
      return fixture.componentInstance;
    }

    it('leaves out a dex whose markets are all delisted', () => {
      const component = mountWith(() => of(allPerpMetas));

      expect(component.dexNames()).toEqual(['xyz', 'mkts']);
    });

    it('opens on the dex of the market already chosen', () => {
      const component = mountWith(() => of(allPerpMetas), 'mkts:GOLD');

      expect(component.selectedDex()).toBe('mkts');
      // Le vivant d'abord : il ne se perd pas derrière les délistés.
      expect(component.filteredMarkets().map((m) => m.name)).toEqual(['mkts:GOLD', 'mkts:US500']);
    });

    it('opens on the first live dex when the chosen market sits on a dead one', () => {
      const component = mountWith(() => of(allPerpMetas), 'vntl:ROBOT');

      expect(component.marketType()).toBe('hip3');
      expect(component.selectedDex()).toBe('xyz');
    });

    it('says the markets could not be loaded instead of spinning forever', () => {
      const component = mountWith(() => throwError(() => new Error('boom')));

      expect(component.isLoadingMarkets()).toBe(false);
      expect(component.loadError()).toBe('Could not load perp markets: boom');
    });

    it('says so when the reply has a shape it cannot read', () => {
      const component = mountWith(() => of([[{ universe: [] }, []]]));

      expect(component.isLoadingMarkets()).toBe(false);
      expect(component.loadError()).toMatch(/entry 0 has no universe/);
      expect(component.dexNames()).toEqual([]);
    });
  });
});
