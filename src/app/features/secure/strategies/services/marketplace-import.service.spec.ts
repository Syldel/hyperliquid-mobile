import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { AuthService } from '@auth/auth.service';
import { ConfigService } from '@services/config.service';
import { MarketplaceApiService } from '@services/marketplace-api.service';
import { StrategyLibraryApiService } from '@services/strategy-library-api.service';
import { StorageService } from '@storage/storage.service';
import { BehaviorSubject } from 'rxjs';
import {
  FakeMarketplaceApi,
  publishedStrategy,
} from '../../../../shared/testing/fake-marketplace-api';
import { FakeStrategyLibraryApi } from '../../../../shared/testing/fake-strategy-library-api';
import { MarketplaceImportService } from './marketplace-import.service';
import { StrategyLibrarySyncService } from './strategy-library-sync.service';
import { StrategyLibraryService } from './strategy-library.service';

class StorageStub {
  readonly store = new Map<string, unknown>();
  async get<T>(key: string): Promise<T | null> {
    return (structuredClone(this.store.get(key)) as T) ?? null;
  }
  async set<T>(key: string, value: T): Promise<void> {
    this.store.set(key, structuredClone(value));
  }
}

/** De bout en bout, contre un compte qui répond comme `nest-mongo-user`. */
describe('MarketplaceImportService', () => {
  let account: FakeStrategyLibraryApi;
  let market: FakeMarketplaceApi;
  let library: StrategyLibraryService;
  let importer: MarketplaceImportService;
  let loggedIn: ReturnType<typeof signal<boolean>>;
  const listing = publishedStrategy({ version: 2 });

  beforeEach(() => {
    account = new FakeStrategyLibraryApi();
    market = new FakeMarketplaceApi(account);
    market.listings = [listing];
    loggedIn = signal(true);
    vi.spyOn(console, 'error').mockImplementation(() => {});

    TestBed.configureTestingModule({
      providers: [
        { provide: StorageService, useValue: new StorageStub() },
        {
          provide: AuthService,
          useValue: {
            currentAddress: signal('0xaaa'),
            isLoggedIn: loggedIn,
            ready$: new BehaviorSubject(true),
          },
        },
        { provide: ConfigService, useValue: { userServiceUrl: 'http://localhost:3010' } },
        { provide: StrategyLibraryApiService, useValue: account },
        { provide: MarketplaceApiService, useValue: market },
      ],
    });
    library = TestBed.inject(StrategyLibraryService);
    importer = TestBed.inject(MarketplaceImportService);
  });

  afterEach(() => vi.restoreAllMocks());

  it('brings the copy of the account here, with its origin and nothing left to send', async () => {
    expect(await importer.importCopy(listing)).toEqual({ kind: 'imported' });

    expect(library.library()!.entries).toEqual([
      {
        document: expect.objectContaining({
          name: 'Breakout',
          description: 'Buys a breakout.',
          forkedFrom: {
            publishedId: listing.publishedId,
            version: 2,
            name: 'Breakout',
            author: 'rabby_01',
          },
        }),
        base: 1,
        pending: 'none',
      },
    ]);
  });

  it('makes a separate copy each time it is asked', async () => {
    await importer.importCopy(listing);
    await importer.importCopy(listing);
    expect(library.documents()).toHaveLength(2);
  });

  // Le compte l'avait rangée, seule la réponse s'est perdue : le passage qui suit le montre.
  it('finds a copy whose answer was lost, instead of reporting a failure', async () => {
    market.failNext(0, { stored: true });
    expect(await importer.importCopy(listing)).toEqual({ kind: 'imported' });
    expect(account.records).toHaveLength(1);
  });

  // Sous l'ancien `id`, le compte rendrait la première copie, annoncée comme la seconde.
  it('makes a second copy when asked again after the lost one was found', async () => {
    market.failNext(0, { stored: true });
    await importer.importCopy(listing);
    await importer.importCopy(listing);
    expect(account.records).toHaveLength(2);
  });

  it('retries under the same id while it does not know, so it never makes two copies', async () => {
    market.failNext(0, { stored: true });
    account.failNext(market['failure']!.error, 'GET');
    expect(await importer.importCopy(listing)).toMatchObject({ kind: 'failed', unsure: true });

    expect(await importer.importCopy(listing)).toEqual({ kind: 'imported' });
    expect(market.imports[1].id).toBe(market.imports[0].id);
    expect(account.records).toHaveLength(1);
  });

  it('takes a new id when the kept one is held by a deletion trace', async () => {
    market.failNext(0, { stored: true });
    account.failNext(market['failure']!.error, 'GET');
    await importer.importCopy(listing);
    account.deleteElsewhere(market.imports[0].id);

    expect(await importer.importCopy(listing)).toEqual({ kind: 'imported' });
    expect(library.documents().map((document) => document.id)).toEqual([market.imports[2].id]);
  });

  it('forgets the id after a definite refusal', async () => {
    market.listings = [{ ...listing, version: 3 }];
    expect(await importer.importCopy(listing)).toEqual({ kind: 'moved', version: 3 });
    market.listings = [];
    expect(await importer.importCopy(listing)).toEqual({ kind: 'gone' });

    expect(market.imports[1].id).not.toBe(market.imports[0].id);
    expect(account.records).toEqual([]);
  });

  // La jonction attend l'accord de l'utilisateur : la copie est sur le compte, pas ici.
  it('says so when this device has not joined the account yet', async () => {
    loggedIn.set(false);
    await library.create('Local work');
    loggedIn.set(true);

    expect(await importer.importCopy(listing)).toEqual({ kind: 'on-account-only', joined: false });
    expect(library.documents().map((document) => document.name)).toEqual(['Local work']);
  });

  it('says so when the copy is stored but the sync that brings it fails', async () => {
    await TestBed.inject(StrategyLibrarySyncService).sync();
    market.failNext(0);
    const { error } = market['failure']!;
    market['failure'] = null;
    account.failNext(error, 'GET');

    expect(await importer.importCopy(listing)).toEqual({ kind: 'on-account-only', joined: true });
  });
});
