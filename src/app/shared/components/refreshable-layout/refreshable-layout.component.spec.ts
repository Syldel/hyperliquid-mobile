import { HttpErrorResponse } from '@angular/common/http';
import { TestBed } from '@angular/core/testing';
import { AuthService } from '@auth/auth.service';
import { RefreshableLayoutComponent } from './refreshable-layout.component';

/**
 * Le tirer-pour-rafraîchir peut faire plus que le chargement ordinaire : sur le chart de watchlist-detail,
 * il passe les caches (bougies du mobile et du bot, ordres du compte). Un geste « rafraîchir » qui
 * resservirait le cache ne rafraîchirait rien.
 */
describe('RefreshableLayoutComponent — pull to refresh', () => {
  const pull = () =>
    ({ target: { complete: vi.fn() } }) as unknown as CustomEvent & {
      target: { complete: ReturnType<typeof vi.fn> };
    };

  const create = (refreshFn: (() => Promise<string>) | null) => {
    TestBed.configureTestingModule({
      providers: [{ provide: AuthService, useValue: { isLoggedIn: () => true } }],
    });
    const fixture = TestBed.createComponent(RefreshableLayoutComponent<string>);
    const fetchFn = vi.fn(async () => 'cached');
    fixture.componentRef.setInput('title', 'Chart');
    fixture.componentRef.setInput('fetchFn', fetchFn);
    fixture.componentRef.setInput('refreshFn', refreshFn);
    fixture.detectChanges();
    fetchFn.mockClear(); // le premier chargement, à la création, ne nous concerne pas ici
    return { component: fixture.componentInstance, fetchFn };
  };

  it('runs the refresh function when one is given, not the ordinary fetch', async () => {
    const refreshFn = vi.fn(async () => 'fresh');
    const { component, fetchFn } = create(refreshFn);
    const event = pull();

    await component.onRefresh(event);

    expect(refreshFn).toHaveBeenCalledTimes(1);
    expect(fetchFn).not.toHaveBeenCalled();
    expect(component.data()).toBe('fresh');
    expect(event.target.complete).toHaveBeenCalled();
  });

  it('falls back to the ordinary fetch without one', async () => {
    const { component, fetchFn } = create(null);

    await component.onRefresh(pull());

    expect(fetchFn).toHaveBeenCalledTimes(1);
    expect(component.data()).toBe('cached');
  });
});

/**
 * Une page qui ne sait pas encore quoi charger passe `null`. Open Orders et Perp Summary rendaient à la
 * place un `of([])` d'attente : le layout l'affichait comme une réponse, et « No open order found »
 * restait à l'écran le temps que le stockage rende la sélection des dex (150 ms mesurées en le
 * ralentissant d'autant, sur un compte qui avait deux ordres ouverts).
 */
describe('RefreshableLayoutComponent — nothing to load yet', () => {
  const create = () => {
    TestBed.configureTestingModule({
      providers: [{ provide: AuthService, useValue: { isLoggedIn: () => true } }],
    });
    const fixture = TestBed.createComponent(RefreshableLayoutComponent<string[]>);
    fixture.componentRef.setInput('title', 'Open Orders');
    fixture.componentRef.setInput('fetchFn', null);
    fixture.detectChanges();
    return fixture;
  };

  it('shows the spinner, never the empty message, while it waits', () => {
    const fixture = create();
    const html = fixture.nativeElement as HTMLElement;

    expect(fixture.componentInstance.showSpinner()).toBe(true);
    expect(html.querySelector('.loading-spinner')).not.toBeNull();
    expect(html.textContent).not.toContain('No data found');
  });

  // Entre le premier rendu et le départ du chargement : un total s'afficherait « 0.00 » un instant.
  it('has no answer before the first load has even started', () => {
    const fixture = create();
    fixture.componentRef.setInput('fetchFn', async () => []);
    expect(fixture.componentInstance.hasAnswer()).toBe(false);
  });

  it('loads as soon as the page knows what to load', async () => {
    const fixture = create();
    const fetchFn = vi.fn(async () => ['order']);

    fixture.componentRef.setInput('fetchFn', fetchFn);
    fixture.detectChanges();
    await fixture.whenStable();

    expect(fetchFn).toHaveBeenCalledTimes(1);
    expect(fixture.componentInstance.data()).toEqual(['order']);
  });

  it('lets a pull to refresh end without loading anything', async () => {
    const fixture = create();
    const complete = vi.fn();

    await fixture.componentInstance.onRefresh({ target: { complete } } as unknown as CustomEvent);

    expect(complete).toHaveBeenCalled();
    expect(fixture.componentInstance.data()).toBeNull();
  });
});

/**
 * Deux chargements en vol : seul le dernier lancé a le droit de s'afficher. Les réponses s'appliquaient
 * dans leur ordre d'arrivée — mesuré sur Open Orders, la lecture lente de l'ancienne sélection de dex
 * remplaçait à l'écran celle de la nouvelle, sans le moindre signe.
 */
describe('RefreshableLayoutComponent — overlapping loads', () => {
  const deferred = <V>() => {
    let resolve!: (value: V) => void;
    let reject!: (error: unknown) => void;
    const promise = new Promise<V>((res, rej) => {
      resolve = res;
      reject = rej;
    });
    return { promise, resolve, reject };
  };

  const setup = () => {
    TestBed.configureTestingModule({
      providers: [{ provide: AuthService, useValue: { isLoggedIn: () => true } }],
    });
    const fixture = TestBed.createComponent(RefreshableLayoutComponent<string>);
    fixture.componentRef.setInput('title', 'Open Orders');
    const old = deferred<string>();
    const latest = deferred<string>();
    const emitted: string[] = [];
    fixture.componentInstance.dataLoaded.subscribe((value) => emitted.push(value));

    fixture.componentRef.setInput('fetchFn', () => old.promise);
    fixture.detectChanges();
    fixture.componentRef.setInput('fetchFn', () => latest.promise);
    fixture.detectChanges();
    return { layout: fixture.componentInstance, old, latest, emitted };
  };

  const settle = () => new Promise((resolve) => setTimeout(resolve));

  it('shows the latest load, even when an older one answers last', async () => {
    const { layout, old, latest, emitted } = setup();

    latest.resolve('new selection');
    await settle();
    old.resolve('old selection');
    await settle();

    expect(layout.data()).toBe('new selection');
    expect(emitted).toEqual(['new selection']);
  });

  // L'indicateur éteint par le premier fini faisait lire comme définitif ce qui allait être remplacé.
  it('keeps the spinner until the latest load is done', async () => {
    const { layout, old, latest } = setup();

    old.resolve('old selection');
    await settle();
    expect(layout.showSpinner()).toBe(true);

    latest.resolve('new selection');
    await settle();
    expect(layout.showSpinner()).toBe(false);
  });

  // Sa réponse n'aurait pas été affichée : annoncer son échec ferait croire que l'écran est faux.
  it('does not announce the failure of a superseded load', async () => {
    const { layout, old, latest } = setup();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);

    old.reject(new Error('network'));
    latest.resolve('new selection');
    await settle();

    expect(layout.failure()).toBeNull();
    expect(warn).toHaveBeenCalled();
    expect(layout.data()).toBe('new selection');
    warn.mockRestore();
  });
});

/**
 * Un échec ne se lit jamais comme une réponse. Jusqu'au 2026-12-08, un toast de 3 secondes passait, puis
 * « No open order found » restait à l'écran, API injoignable.
 */
describe('RefreshableLayoutComponent — a load that fails', () => {
  const offline = new HttpErrorResponse({ status: 0 });
  let answer: () => Promise<string[]>;

  const create = async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    TestBed.configureTestingModule({
      providers: [{ provide: AuthService, useValue: { isLoggedIn: () => true } }],
    });
    const fixture = TestBed.createComponent(RefreshableLayoutComponent<string[]>);
    const layout = fixture.componentInstance;
    fixture.componentRef.setInput('title', 'Open Orders');
    fixture.componentRef.setInput('emptyMessage', 'No open order found');
    const settle = async () => {
      fixture.detectChanges();
      await new Promise((resolve) => setTimeout(resolve));
      fixture.detectChanges();
      return (fixture.nativeElement as HTMLElement).textContent;
    };
    /** Une autre question : une période, un dex, ou la relecture qui suit un ordre. */
    const ask = () => {
      fixture.componentRef.setInput('fetchFn', () => answer());
      return settle();
    };
    const pull = async () => {
      await layout.onRefresh({ target: { complete: () => undefined } } as unknown as CustomEvent);
      return settle();
    };
    return { layout, ask, pull, settle };
  };

  const fails = () => Promise.reject(offline);
  const works = (orders: string[]) => async () => orders;
  afterEach(() => vi.restoreAllMocks());

  it('says so, and why, instead of the empty message', async () => {
    answer = fails;
    const { layout, ask } = await create();
    const text = await ask();
    expect(text).toContain('Could not load this page');
    expect(text).toContain('No connection');
    expect(text).not.toContain('No open order found');
    expect(layout.hasAnswer()).toBe(false);
  });

  it('loads again on Retry, and then only shows the answer', async () => {
    answer = fails;
    const { layout, ask, settle } = await create();
    await ask();
    answer = works([]);
    await layout.retry();
    const text = await settle();
    expect(text).toContain('No open order found');
    expect(text).not.toContain('Could not load');
    expect(layout.hasAnswer()).toBe(true);
  });

  // L'ancienne liste répondrait à l'ancienne question : d'autres dates, un autre dex, avant l'ordre.
  it('does not leave the previous answer under a new question', async () => {
    answer = works([]);
    const { layout, ask, pull } = await create();
    await ask();
    answer = fails;
    expect(await ask()).not.toContain('No open order found');
    expect(layout.hasAnswer()).toBe(false);
    // Un rafraîchissement raté ne la fait pas revenir non plus.
    expect(await pull()).not.toContain('No open order found');
  });

  it('keeps what was read when a pull to refresh fails, and says when it was read', async () => {
    answer = works([]);
    const { layout, ask, pull, settle } = await create();
    await ask();
    layout.readAt.set(new Date(2026, 11, 8, 9, 5).getTime());
    answer = fails;
    const text = await pull();
    expect(text).toContain('This was read at 09:05');
    expect(text).toContain('No open order found');
    expect(layout.hasAnswer()).toBe(true);

    // « Retry » raté non plus ne retire rien ; réussi, il efface l'avertissement.
    await layout.retry();
    expect(await settle()).toContain('This was read at 09:05');
    answer = works([]);
    await layout.retry();
    expect(await settle()).not.toContain('Could not refresh');
  });

  it.each([
    [new HttpErrorResponse({ status: 401 }), 'Sign in again'],
    [new HttpErrorResponse({ status: 429 }), 'Wait a minute'],
    [new HttpErrorResponse({ status: 502 }), '(502)'],
    [new TypeError('x is undefined'), 'could not be read'],
  ])('names the cause of %s', async (error, reason) => {
    answer = () => Promise.reject(error);
    const { ask } = await create();
    expect(await ask()).toContain(reason);
  });
});

/**
 * La watchlist change sans chargement : une synchronisation en tâche de fond apporte les charts d'un
 * appareil neuf. Le layout ne doit pas garder « No pairs » sous des cartes arrivées depuis.
 */
describe('RefreshableLayoutComponent — a list the page knows better', () => {
  const create = (loaded: string[]) => {
    TestBed.configureTestingModule({
      providers: [{ provide: AuthService, useValue: { isLoggedIn: () => true } }],
    });
    const fixture = TestBed.createComponent(RefreshableLayoutComponent<string[]>);
    fixture.componentRef.setInput('title', 'Watchlist');
    fixture.componentRef.setInput('fetchFn', async () => loaded);
    fixture.detectChanges();
    return fixture;
  };

  it('follows what the page says over what the last load returned', async () => {
    const fixture = create([]);
    await fixture.whenStable();
    expect(fixture.componentInstance.isEmpty()).toBe(true);

    fixture.componentRef.setInput('empty', false);
    expect(fixture.componentInstance.isEmpty()).toBe(false);

    fixture.componentRef.setInput('empty', true);
    expect(fixture.componentInstance.isEmpty()).toBe(true);
  });

  it('goes by the last load when the page says nothing', async () => {
    const fixture = create(['BTC']);
    await fixture.whenStable();

    expect(fixture.componentInstance.isEmpty()).toBe(false);
  });
});
