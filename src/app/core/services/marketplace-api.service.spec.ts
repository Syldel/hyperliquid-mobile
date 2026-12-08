import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { WITH_WALLET_TOKEN } from '../interceptors/auth.interceptor';
import { ConfigService } from './config.service';
import { MarketplaceApiService } from './marketplace-api.service';

describe('MarketplaceApiService', () => {
  let api: MarketplaceApiService;
  let http: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: ConfigService, useValue: { userServiceUrl: 'http://account' } },
      ],
    });
    api = TestBed.inject(MarketplaceApiService);
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => http.verify());

  it('reads the marketplace with the token of the wallet: no anonymous route exists', () => {
    api.list().subscribe();
    const { request } = http.expectOne('http://account/marketplace');
    expect(request.method).toBe('GET');
    expect(request.context.get(WITH_WALLET_TOKEN)).toBe(true);
  });

  it('names the listing in the route, and the id and version of the copy in the body', () => {
    api.importCopy('pub_a', { id: 'st_a', version: 2 }).subscribe();
    const { request } = http.expectOne('http://account/marketplace/pub_a/import');
    expect(request.method).toBe('POST');
    expect(request.body).toEqual({ id: 'st_a', version: 2 });
    expect(request.context.get(WITH_WALLET_TOKEN)).toBe(true);
  });

  // Le compte copie ce qu'il range : le contenu n'est pas dans la requête.
  it('publishes by naming the document and its version', () => {
    api.publish({ strategyId: 'st_a', version: 3 }).subscribe();
    const { request } = http.expectOne('http://account/marketplace');
    expect(request.method).toBe('POST');
    expect(request.body).toEqual({ strategyId: 'st_a', version: 3 });
    expect(request.context.get(WITH_WALLET_TOKEN)).toBe(true);
  });

  it('unpublishes a listing by its id', () => {
    api.unpublish('pub_a').subscribe();
    const { request } = http.expectOne('http://account/marketplace/pub_a');
    expect(request.method).toBe('DELETE');
    expect(request.context.get(WITH_WALLET_TOKEN)).toBe(true);
  });
});
