import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import type { PairDocument, PairRecord } from '@syldel/trading-shared-types';
import { WITH_WALLET_TOKEN } from '../interceptors/auth.interceptor';
import { ConfigService } from './config.service';
import { PairsApiService } from './pairs-api.service';

/**
 * Les paires s'écrivent une par une sur le compte. Ce qui compte : que chaque
 * écriture parte au bon endroit, authentifiée, avec la version lue — et qu'un
 * refus du compte arrive jusqu'à l'écran tel quel, puisque c'est lui qui fait
 * autorité, jamais la validation locale.
 */
describe('PairsApiService', () => {
  let service: PairsApiService;
  let httpMock: HttpTestingController;
  let config: { userServiceUrl: string };

  const PAIR: PairDocument = { name: 'xyz:BRENTOIL', ratio: 5, interval: '240', enabled: true };
  const RECORD: PairRecord = {
    ...PAIR,
    id: 'pr_0123456789abcdef01234567',
    exchange: 'hyperliquid',
    version: 3,
    createdAt: '2026-12-01T10:00:00.000Z',
    storedAt: '2026-12-01T11:00:00.000Z',
  };

  beforeEach(() => {
    config = { userServiceUrl: 'http://user.test' };
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: ConfigService, useValue: config },
      ],
    });
    service = TestBed.inject(PairsApiService);
    httpMock = TestBed.inject(HttpTestingController);
  });

  afterEach(() => httpMock.verify());

  it('lists the pairs of the account', () => {
    let received: PairRecord[] | undefined;
    service.list().subscribe((pairs) => (received = pairs));

    const call = httpMock.expectOne('http://user.test/pairs');
    expect(call.request.method).toBe('GET');
    call.flush([RECORD]);
    expect(received).toEqual([RECORD]);
  });

  it('creates a pair on an exchange', () => {
    service.create('hyperliquid', PAIR).subscribe();

    const call = httpMock.expectOne('http://user.test/pairs');
    expect(call.request.method).toBe('POST');
    expect(call.request.body).toEqual({ exchange: 'hyperliquid', pair: PAIR });
    call.flush(RECORD);
  });

  // La version lue part avec l'écriture : c'est elle qui fait refuser une
  // écriture faite sur une copie dépassée.
  it('replaces a pair with the version it was read at', () => {
    service.replace(RECORD.id, PAIR, 3).subscribe();

    const call = httpMock.expectOne(`http://user.test/pairs/${RECORD.id}`);
    expect(call.request.method).toBe('PUT');
    expect(call.request.body).toEqual({ pair: PAIR, expectedVersion: 3 });
    call.flush(RECORD);
  });

  it('deletes a pair at the version it was read at', () => {
    service.remove(RECORD.id, 3).subscribe();

    const call = httpMock.expectOne(
      (req) => req.url === `http://user.test/pairs/${RECORD.id}` && req.method === 'DELETE',
    );
    expect(call.request.params.get('expectedVersion')).toBe('3');
    call.flush(null, { status: 204, statusText: 'No Content' });
  });

  it('switches an exchange, and nothing else', () => {
    service.setExchangeEnabled('hyperliquid', false).subscribe();

    const call = httpMock.expectOne('http://user.test/exchanges/hyperliquid');
    expect(call.request.method).toBe('PATCH');
    expect(call.request.body).toEqual({ enabled: false });
    call.flush({ exchange: 'hyperliquid', enabled: false });
  });

  // Écrire une paire sans jeton serait refusé — ou pire, accepté par un
  // serveur mal configuré. Le jeton n'est pas optionnel ici.
  it('asks for the wallet token on every call', () => {
    service.list().subscribe();
    service.create('hyperliquid', PAIR).subscribe();
    service.replace(RECORD.id, PAIR, 3).subscribe();
    service.remove(RECORD.id, 3).subscribe();
    service.setExchangeEnabled('hyperliquid', true).subscribe();

    const calls = httpMock.match(() => true);
    expect(calls).toHaveLength(5);
    for (const call of calls) {
      expect(call.request.context.get(WITH_WALLET_TOKEN)).toBe(true);
      call.flush({});
    }
  });

  it('reads the user service URL at call time', () => {
    config.userServiceUrl = 'http://other-user.test';

    service.list().subscribe();

    httpMock.expectOne('http://other-user.test/pairs').flush([]);
  });

  it('lets a refusal of the account reach the caller untouched', () => {
    let error: { status: number; error: unknown } | undefined;
    const body = { code: 'STALE_VERSION', message: 'changed', current: RECORD };

    service.replace(RECORD.id, PAIR, 2).subscribe({ error: (e) => (error = e) });
    httpMock
      .expectOne(`http://user.test/pairs/${RECORD.id}`)
      .flush(body, { status: 409, statusText: 'Conflict' });

    expect(error?.status).toBe(409);
    expect(error?.error).toEqual(body);
  });
});
