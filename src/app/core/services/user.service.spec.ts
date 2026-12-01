import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { WITH_WALLET_TOKEN } from '../interceptors/auth.interceptor';
import { ConfigService } from './config.service';
import { UserService } from './user.service';

/**
 * Le compte se lit ici ; ses paires s'écrivent une par une par
 * `PairsApiService` (étape 5a, voir `pairs-api.service.spec.ts`).
 */
describe('UserService', () => {
  let service: UserService;
  let httpMock: HttpTestingController;
  let config: { userServiceUrl: string };

  beforeEach(() => {
    config = { userServiceUrl: 'http://user.test' };
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: ConfigService, useValue: config },
      ],
    });
    service = TestBed.inject(UserService);
    httpMock = TestBed.inject(HttpTestingController);
  });

  afterEach(() => httpMock.verify());

  describe('getMe', () => {
    it('reads the account with the wallet token', () => {
      service.getMe().subscribe();

      const call = httpMock.expectOne('http://user.test/auth/me');
      expect(call.request.method).toBe('GET');
      expect(call.request.context.get(WITH_WALLET_TOKEN)).toBe(true);
      call.flush({});
    });
  });
});
