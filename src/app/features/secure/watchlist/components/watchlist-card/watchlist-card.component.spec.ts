import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { AppLifecycleService } from '@services/app-lifecycle.service';
import { HyperliquidCandleService } from '@services/hyperliquid-candle.service';
import { PreferencesService } from '@services/preferences.service';
import type { CandleSnapshot } from '@syldel/hl-shared-types';
import { Observable, of, throwError } from 'rxjs';
import { WATCHLIST_ITEM_SCHEMA_VERSION } from '../../models/watchlist-item.model';
import { WatchlistCardComponent } from './watchlist-card.component';

/**
 * Une carte sans bougies le dit, à la place du chart.
 *
 * Le 2026-12-22, la carte d'une paire spot restait vide : le motif était bien dans le gabarit, mais dans le
 * flux, donc sous le chart et hors de la carte, qui rogne ce qui dépasse. D'où des tests qui lisent aussi le
 * **style calculé** : le texte présent dans le DOM n'a jamais suffi à le rendre visible. Le dessin des
 * bougies, lui, est un canvas que jsdom ne sait pas peindre : `initChart` est neutralisé, et le chart se
 * vérifie à l'écran.
 */
describe('WatchlistCardComponent without candles', () => {
  const candles = [
    { t: 0, o: '100', h: '120', l: '90', c: '110' },
    { t: 3_600_000, o: '110', h: '130', l: '100', c: '125' },
  ] as unknown as CandleSnapshot[];
  const serverError = () => throwError(() => ({ status: 500 }));

  /** Ce que rend la prochaine lecture de bougies. */
  let answer: () => Observable<CandleSnapshot[]>;
  let foreground: ReturnType<typeof signal<number>>;

  const create = () => {
    const fixture = TestBed.createComponent(WatchlistCardComponent);
    fixture.componentRef.setInput('item', {
      coin: 'HYPE/USDC',
      interval: '1h',
      addedAt: 1,
      updatedAt: 1,
      schemaVersion: WATCHLIST_ITEM_SCHEMA_VERSION,
      layout: { activeIndicators: [], strategyRefs: [], expressionRefs: [] },
    });
    fixture.detectChanges();
    fixture.detectChanges();
    const host = fixture.nativeElement as HTMLElement;
    return {
      reload: () => {
        foreground.update((count) => count + 1);
        fixture.detectChanges();
      },
      error: () => host.querySelector<HTMLElement>('.wl-card__error'),
      chart: () => host.querySelector<HTMLElement>('.wl-card__chart')!,
      price: () => host.querySelector('.wl-card__price')?.textContent?.trim(),
      badge: () => host.querySelector('.wl-card__badge'),
    };
  };

  beforeEach(() => {
    foreground = signal(0);
    vi.spyOn(
      WatchlistCardComponent.prototype as unknown as { initChart(): void },
      'initChart',
    ).mockImplementation(() => {});
    TestBed.configureTestingModule({
      providers: [
        { provide: HyperliquidCandleService, useValue: { getRecentCandles: () => answer() } },
        { provide: AppLifecycleService, useValue: { foregroundCount: foreground } },
        { provide: PreferencesService, useValue: { locale: () => 'en-US' } },
      ],
    });
  });

  afterEach(() => vi.restoreAllMocks());

  it('says that the candles could not be loaded', () => {
    answer = serverError;

    expect(create().error()?.textContent).toBe('Failed to load');
  });

  // Le marché a répondu, il n'a rien à montrer : ce n'est pas la même chose qu'une panne.
  it('says that the market has no candles when the answer is empty', () => {
    answer = () => of([]);

    expect(create().error()?.textContent).toBe('No data');
  });

  it('puts the reason over the chart area, not below it', () => {
    answer = serverError;
    const { error } = create();

    expect(getComputedStyle(error()!).position).toBe('absolute');
  });

  // Un prix ou un chart d'avant l'échec passerait pour celui de maintenant.
  it('takes away the price, the change and the chart of the previous read', () => {
    answer = () => of(candles);
    const card = create();
    expect(card.price()).toBe('125');
    expect(card.badge()).not.toBeNull();
    expect(getComputedStyle(card.chart()).visibility).toBe('visible');

    answer = serverError;
    card.reload();

    expect(card.price()).toBe('—');
    expect(card.badge()).toBeNull();
    expect(getComputedStyle(card.chart()).visibility).toBe('hidden');
  });

  it('shows the candles again, and no reason, once a read succeeds', () => {
    answer = serverError;
    const card = create();

    answer = () => of(candles);
    card.reload();

    expect(card.error()).toBeNull();
    expect(card.price()).toBe('125');
    expect(getComputedStyle(card.chart()).visibility).toBe('visible');
  });
});
