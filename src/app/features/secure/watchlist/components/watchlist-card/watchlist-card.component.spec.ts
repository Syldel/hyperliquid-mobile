import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { AppLifecycleService } from '@services/app-lifecycle.service';
import { HyperliquidCandleService } from '@services/hyperliquid-candle.service';
import { PreferencesService } from '@services/preferences.service';
import type { CandleSnapshot } from '@syldel/hl-shared-types';
import { ModalController } from '@ionic/angular/standalone';
import { Observable, of, Subject, throwError } from 'rxjs';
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
const candles = [
  { t: 0, o: '100', h: '120', l: '90', c: '110' },
  { t: 3_600_000, o: '110', h: '130', l: '100', c: '125' },
] as unknown as CandleSnapshot[];

const itemOf = (interval = '1h', updatedAt = 1) => ({
  coin: 'HYPE/USDC',
  interval,
  addedAt: 1,
  updatedAt,
  schemaVersion: WATCHLIST_ITEM_SCHEMA_VERSION,
  layout: { activeIndicators: [], strategyRefs: [], expressionRefs: [] },
});

/** jsdom n'a pas de `ResizeObserver` : celui-ci garde sa fonction, que le test appelle à la place du navigateur. */
class ResizeObserverStub {
  static last: ResizeObserverStub | null = null;
  readonly observe = vi.fn();
  readonly disconnect = vi.fn();
  constructor(readonly notify: () => void) {
    ResizeObserverStub.last = this;
  }
}

beforeEach(() => vi.stubGlobal('ResizeObserver', ResizeObserverStub));
afterEach(() => {
  ResizeObserverStub.last = null;
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('WatchlistCardComponent without candles', () => {
  const serverError = () => throwError(() => ({ status: 500 }));

  /** Ce que rend la prochaine lecture de bougies. */
  let answer: () => Observable<CandleSnapshot[]>;
  let foreground: ReturnType<typeof signal<number>>;

  const create = () => {
    const fixture = TestBed.createComponent(WatchlistCardComponent);
    fixture.componentRef.setInput('item', itemOf());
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

/**
 * Une carte lit ses bougies une fois, et relit quand ce qu'elle affiche change.
 *
 * Jusqu'au 2026-12-22, chaque carte lisait deux fois à sa création, donc pesait double sur la limite de débit
 * d'Hyperliquid, qui vaut pour toute l'IP. Et elle ne relisait pas quand son intervalle changeait ailleurs que
 * chez elle : l'étiquette disait `5m` au-dessus de bougies d'une heure.
 */
describe('WatchlistCardComponent reading its candles', () => {
  const drawn = {
    setData: vi.fn(),
    fitContent: vi.fn(),
    applyOptions: vi.fn(),
  };
  let getRecentCandles: ReturnType<typeof vi.fn>;
  let foreground: ReturnType<typeof signal<number>>;

  const create = () => {
    const fixture = TestBed.createComponent(WatchlistCardComponent);
    fixture.componentRef.setInput('item', itemOf());
    fixture.detectChanges();
    fixture.detectChanges();
    return {
      fixture,
      card: fixture.componentInstance,
      show: (item: ReturnType<typeof itemOf>) => {
        fixture.componentRef.setInput('item', item);
        fixture.detectChanges();
      },
      frame: (width: number, height: number) => {
        const el = (fixture.nativeElement as HTMLElement).querySelector('.wl-card__chart')!;
        vi.spyOn(el, 'clientWidth', 'get').mockReturnValue(width);
        vi.spyOn(el, 'clientHeight', 'get').mockReturnValue(height);
        ResizeObserverStub.last!.notify();
      },
    };
  };

  beforeEach(() => {
    Object.values(drawn).forEach((spy) => spy.mockReset());
    foreground = signal(0);
    getRecentCandles = vi.fn(() => of(candles));
    vi.spyOn(
      WatchlistCardComponent.prototype as unknown as { initChart(): void },
      'initChart',
    ).mockImplementation(function (this: unknown) {
      Object.assign(this as object, {
        series: { setData: drawn.setData },
        chart: {
          applyOptions: drawn.applyOptions,
          timeScale: () => ({ fitContent: drawn.fitContent }),
          remove: () => {},
        },
      });
    });
    TestBed.configureTestingModule({
      providers: [
        { provide: HyperliquidCandleService, useValue: { getRecentCandles } },
        { provide: AppLifecycleService, useValue: { foregroundCount: foreground } },
        { provide: PreferencesService, useValue: { locale: () => 'en-US' } },
      ],
    });
  });

  it('reads once when it is created', () => {
    create();

    expect(getRecentCandles.mock.calls).toEqual([['HYPE/USDC', '1h']]);
  });

  // Le cache répond aussitôt : lues avant que le chart existe, ces bougies n'auraient rien où se dessiner.
  it('draws the candles of that single read, even served at once by the cache', () => {
    create();

    expect(drawn.setData).toHaveBeenCalledTimes(1);
    expect(drawn.setData.mock.calls[0][0]).toHaveLength(2);
    expect(drawn.fitContent).toHaveBeenCalled();
  });

  it('reads once more each time the app comes back to the foreground', () => {
    const { fixture } = create();

    foreground.set(1);
    fixture.detectChanges();

    expect(getRecentCandles).toHaveBeenCalledTimes(2);
  });

  it('reads once more each time the list is pulled', () => {
    const { fixture } = create();

    fixture.componentRef.setInput('refreshes', 1);
    fixture.detectChanges();

    expect(getRecentCandles).toHaveBeenCalledTimes(2);
  });

  it('reads the candles of its new interval, wherever the change came from', () => {
    const { show } = create();

    show(itemOf('5m', 2));

    expect(getRecentCandles.mock.calls).toEqual([
      ['HYPE/USDC', '1h'],
      ['HYPE/USDC', '5m'],
    ]);
  });

  it('reads nothing when a sync replaces its item without changing what it shows', () => {
    const { show } = create();

    show(itemOf('1h', 2));

    expect(getRecentCandles).toHaveBeenCalledTimes(1);
  });

  it('ignores the late answer of the interval it no longer shows', () => {
    const oneHour = new Subject<CandleSnapshot[]>();
    getRecentCandles.mockImplementation((_coin: string, interval: string) =>
      interval === '1h' ? oneHour : of(candles.slice(0, 1)),
    );
    const { card, show } = create();

    show(itemOf('5m', 2));
    oneHour.next(candles);

    expect(card.currentPrice()).toBe(110);
    expect(drawn.setData).toHaveBeenCalledTimes(1);
  });

  it('draws nothing once it is destroyed', () => {
    const late = new Subject<CandleSnapshot[]>();
    getRecentCandles.mockReturnValue(late);
    const { fixture } = create();

    fixture.destroy();
    late.next(candles);

    expect(drawn.setData).not.toHaveBeenCalled();
    expect(ResizeObserverStub.last!.disconnect).toHaveBeenCalled();
  });

  // L'écriture peut être refusée : les bougies du nouvel intervalle seraient alors sous l'ancienne étiquette.
  it('leaves the read to the saved item when its interval is edited', async () => {
    const { card } = create();
    const updates: unknown[] = [];
    card.itemUpdated.subscribe((update) => updates.push(update));
    const edited = { coin: 'HYPE/USDC', interval: '5m' };
    vi.spyOn(TestBed.inject(ModalController), 'create').mockResolvedValue({
      present: async () => {},
      onDidDismiss: async () => ({ data: edited, role: 'confirm' }),
    } as unknown as HTMLIonModalElement);

    await card.openEditModal(new Event('click'));

    expect(updates).toEqual([edited]);
    expect(getRecentCandles).toHaveBeenCalledTimes(1);
  });

  // La page crée ses cartes avant de les afficher : le chart naît large de 0, et ses bougies peuvent être là avant.
  it('takes the size of its frame when it is shown, without another read', () => {
    const { frame } = create();
    drawn.fitContent.mockClear();

    frame(138, 64);

    expect(drawn.applyOptions).toHaveBeenCalledWith({ width: 138, height: 64 });
    expect(drawn.fitContent).toHaveBeenCalledTimes(1);
    expect(getRecentCandles).toHaveBeenCalledTimes(1);
  });

  // Un élément de grille ne descend pas sous son contenu, ici un canvas de largeur fixe : le cadre ne rétrécirait
  // jamais, et le chart n'aurait rien à suivre.
  it('lets its column shrink below the width of its chart', () => {
    const { fixture } = create();

    expect(getComputedStyle(fixture.nativeElement as HTMLElement).minWidth).toMatch(/^0(px)?$/);
  });

  it('keeps its size while the list is hidden', () => {
    const { frame } = create();

    frame(0, 0);

    expect(drawn.applyOptions).not.toHaveBeenCalled();
  });
});
