import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { CandleSnapshot, CandleSnapshotRequest } from '@syldel/hl-shared-types';
import { ConfigService } from './config.service';
import { HyperliquidCandleService } from './hyperliquid-candle.service';

/**
 * Le cache des bougies du chart sans surcouche, et ce qu'un rafraîchissement forcé en fait.
 *
 * Forcer saute la lecture du cache mais pas son écriture : sinon, le premier appel ordinaire après un
 * rafraîchissement resservait les bougies d'avant, et le chart reculait.
 */
describe('HyperliquidCandleService — cache', () => {
  let service: HyperliquidCandleService;
  let httpMock: HttpTestingController;

  // 1H : TTL 15 min. La fenêtre est fixe pour que la clé ne change pas entre deux appels.
  const req: CandleSnapshotRequest = {
    coin: 'BTC',
    interval: '1h',
    startTime: 1_800_000_000_000,
    endTime: 1_800_003_600_000,
  };
  const before = [{ t: 1, c: '100' }] as unknown as CandleSnapshot[];
  const after = [{ t: 1, c: '101' }] as unknown as CandleSnapshot[];
  const url = 'https://api.test/info';

  const read = (options?: { fresh?: boolean }) => {
    let received: CandleSnapshot[] | undefined;
    service.getCandles(req, options).subscribe((candles) => (received = candles));
    return () => received;
  };

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: ConfigService, useValue: { hyperliquidPublicUrl: 'https://api.test' } },
      ],
    });
    service = TestBed.inject(HyperliquidCandleService);
    httpMock = TestBed.inject(HttpTestingController);
  });

  afterEach(() => httpMock.verify());

  it('serves a second identical read from the cache', () => {
    read();
    httpMock.expectOne(url).flush(before);

    const second = read();

    httpMock.expectNone(url);
    expect(second()).toBe(before);
  });

  it('reads the network again when asked for fresh candles', () => {
    read();
    httpMock.expectOne(url).flush(before);

    const fresh = read({ fresh: true });
    httpMock.expectOne(url).flush(after);

    expect(fresh()).toBe(after);
  });

  it('keeps the fresh candles for the next ordinary read', () => {
    read();
    httpMock.expectOne(url).flush(before);
    read({ fresh: true });
    httpMock.expectOne(url).flush(after);

    const next = read();

    httpMock.expectNone(url);
    expect(next()).toBe(after);
  });

  // L'heure affichée à côté du prix, derrière une horloge : celle de la lecture, d'où que sortent les bougies.
  describe('when the candles were received', () => {
    const t0 = 1_800_000_000_000;

    beforeEach(() => {
      vi.useFakeTimers({ toFake: ['Date'] });
      vi.setSystemTime(t0);
    });

    afterEach(() => vi.useRealTimers());

    const readTimed = (options?: { fresh?: boolean }) => {
      let received: { candles: CandleSnapshot[]; readAt: number } | undefined;
      service.getCandlesWithTime(req, options).subscribe((timed) => (received = timed));
      return () => received;
    };

    // Re-dater au moment du service ferait passer le cache pour une lecture neuve.
    it('gives the time of the read for a cache hit, not the time of the hit', () => {
      readTimed();
      httpMock.expectOne(url).flush(before);

      vi.setSystemTime(t0 + 60_000);
      const hit = readTimed();

      expect(hit()).toEqual({ candles: before, readAt: t0 });
    });

    // La réception, pas l'envoi : un appel lent ne doit pas vieillir des bougies qui viennent d'arriver.
    it('dates a network read when the answer arrives', () => {
      const timed = readTimed({ fresh: true });
      vi.setSystemTime(t0 + 3_000);
      httpMock.expectOne(url).flush(after);

      expect(timed()).toEqual({ candles: after, readAt: t0 + 3_000 });
    });
  });
});

/**
 * Le nom sous lequel une paire part à l'API.
 *
 * Mesuré le 2026-12-22 : `candleSnapshot` rend `500` (corps `null`) pour `HYPE/USDC`, et les bougies pour
 * `@107`. `PURR/USDC` est la seule paire spot qui part sous son nom d'affichage. Le service de marché est
 * le vrai : c'est lui qui lit `spotMeta`, et le nombre de ses requêtes fait partie de la règle.
 */
describe('HyperliquidCandleService — the name sent to the API', () => {
  let service: HyperliquidCandleService;
  let httpMock: HttpTestingController;

  const url = 'https://api.test/info';
  const candles = [{ t: 1, c: '100' }] as unknown as CandleSnapshot[];
  // Index et noms relevés sur l'API le 2026-12-22, réduits aux paires utiles.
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

  const request = (coin: string): CandleSnapshotRequest => ({
    coin,
    interval: '1h',
    startTime: 1_800_000_000_000,
    endTime: 1_800_003_600_000,
  });

  /** Lit des bougies ; `result` se remplit quand la réponse, ou l'échec, arrive. */
  const read = (coin: string, options?: { fresh?: boolean }) => {
    const result: { candles?: CandleSnapshot[]; error?: { status?: number } } = {};
    service.getCandles(request(coin), options).subscribe({
      next: (value) => (result.candles = value),
      error: (error) => (result.error = error),
    });
    return result;
  };

  const expectSpotMeta = () =>
    httpMock.expectOne((call) => (call.body as { type: string }).type === 'spotMeta');
  const expectCandles = () =>
    httpMock.expectOne((call) => (call.body as { type: string }).type === 'candleSnapshot');

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: ConfigService, useValue: { hyperliquidPublicUrl: 'https://api.test' } },
      ],
    });
    service = TestBed.inject(HyperliquidCandleService);
    httpMock = TestBed.inject(HttpTestingController);
  });

  afterEach(() => httpMock.verify());

  it('asks for a spot pair under its protocol name, and changes nothing else in the request', () => {
    const result = read('HYPE/USDC');
    expectSpotMeta().flush(SPOT_META);

    const call = expectCandles();
    expect(call.request.body).toEqual({
      type: 'candleSnapshot',
      req: { ...request('HYPE/USDC'), coin: '@107' },
    });
    call.flush(candles);

    expect(result.candles).toBe(candles);
  });

  it('keeps the name of PURR/USDC, the one pair the API knows by its display name', () => {
    read('PURR/USDC');
    expectSpotMeta().flush(SPOT_META);

    const call = expectCandles();
    expect(call.request.body.req.coin).toBe('PURR/USDC');
    call.flush(candles);
  });

  // La carte et le mini-chart passent par là, pas par `getCandles` directement.
  it('converts the name for the recent candles too', () => {
    service.getRecentCandles('HYPE/USDC', '1h').subscribe();
    expectSpotMeta().flush(SPOT_META);

    const call = expectCandles();
    expect(call.request.body.req.coin).toBe('@107');
    call.flush(candles);
  });

  // Un perp est le cas ordinaire : la correction du spot ne doit rien lui coûter.
  it.each(['BTC', 'xyz:BRENTOIL'])('sends %s as it is, in a single request', (coin) => {
    const result = read(coin);

    // `expectOne` sur l'adresse, sans regarder le type : une lecture de `spotMeta` en plus échouerait ici.
    const call = httpMock.expectOne(url);
    expect(call.request.body).toEqual({ type: 'candleSnapshot', req: request(coin) });
    call.flush(candles);

    expect(result.candles).toBe(candles);
  });

  it('serves a spot pair from the cache under the name it was asked for', () => {
    read('HYPE/USDC');
    expectSpotMeta().flush(SPOT_META);
    expectCandles().flush(candles);

    const second = read('HYPE/USDC');
    httpMock.expectNone(url);
    expect(second.candles).toBe(candles);

    // `invalidate` reçoit le nom que l'appelant connaît : celui de l'app, pas `@107`.
    service.invalidate('HYPE/USDC');
    read('HYPE/USDC');
    expectCandles().flush(candles);
  });

  // Une carte dont on n'a pas pu lire le nom ne doit ni rester en chargement, ni demander un nom douteux.
  it('fails, without asking for candles, when the spot names cannot be read', () => {
    const result = read('HYPE/USDC');
    expectSpotMeta().flush('boom', { status: 500, statusText: 'Server Error' });

    httpMock.expectNone(url);
    expect(result.error).toMatchObject({ status: 500 });
  });
});
