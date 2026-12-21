import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { ConfigService } from '@services/config.service';
import { WITH_WALLET_TOKEN } from '../../../../core/interceptors/auth.interceptor';
import { WATCHLIST_ITEM_SCHEMA_VERSION, type WatchlistItem } from '../models/watchlist-item.model';
import type { ChartRecord } from '../utils/chart-sync.util';
import { ChartLayoutApiService } from './chart-layout-api.service';

/**
 * Chaque route part au bon endroit, authentifiée, la paire dans la requête et la version lue avec
 * l'écriture. Les paires d'épreuve sont celles qui portent un `/` (spot) et un `:` (HIP-3).
 */
describe('ChartLayoutApiService', () => {
  let service: ChartLayoutApiService;
  let httpMock: HttpTestingController;

  const chart = (coin: string): WatchlistItem => ({
    coin,
    interval: '4h',
    addedAt: 1,
    updatedAt: 2,
    schemaVersion: WATCHLIST_ITEM_SCHEMA_VERSION,
    layout: { activeIndicators: [], strategyRefs: [], expressionRefs: [] },
  });
  const record = (coin: string): ChartRecord => ({
    ...chart(coin),
    version: 3,
    storedAt: '2026-12-21T10:00:00.000Z',
    deletedAt: null,
  });

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: ConfigService, useValue: { userServiceUrl: 'http://user.test' } },
      ],
    });
    service = TestBed.inject(ChartLayoutApiService);
    httpMock = TestBed.inject(HttpTestingController);
  });

  afterEach(() => httpMock.verify());

  it('lists the charts of the account, with the wallet token', () => {
    let received: ChartRecord[] | undefined;
    service.list().subscribe((records) => (received = records));

    const call = httpMock.expectOne('http://user.test/charts');
    expect(call.request.method).toBe('GET');
    expect(call.request.context.get(WITH_WALLET_TOKEN)).toBe(true);
    call.flush([record('BTC')]);
    expect(received).toEqual([record('BTC')]);
  });

  it('writes a chart at the version it rests on, its pair in the query', () => {
    service.write(chart('HYPE/USDC'), 3).subscribe();

    const call = httpMock.expectOne((req) => req.url === 'http://user.test/charts');
    expect(call.request.method).toBe('PUT');
    expect(call.request.params.get('coin')).toBe('HYPE/USDC');
    expect(call.request.urlWithParams).toBe('http://user.test/charts?coin=HYPE/USDC');
    expect(call.request.body).toEqual({ document: chart('HYPE/USDC'), expectedVersion: 3 });
    expect(call.request.context.get(WITH_WALLET_TOKEN)).toBe(true);
    call.flush(record('HYPE/USDC'));
  });

  it('removes a chart at the version it rests on', () => {
    service.remove('xyz:BRENTOIL', 3).subscribe();

    const call = httpMock.expectOne((req) => req.url === 'http://user.test/charts');
    expect(call.request.method).toBe('DELETE');
    expect(call.request.urlWithParams).toBe(
      'http://user.test/charts?coin=xyz:BRENTOIL&expectedVersion=3',
    );
    expect(call.request.context.get(WITH_WALLET_TOKEN)).toBe(true);
    call.flush({ ...record('xyz:BRENTOIL'), deletedAt: '2026-12-21T11:00:00.000Z' });
  });
});
