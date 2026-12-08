import { HttpErrorResponse } from '@angular/common/http';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { AuthService } from '@auth/auth.service';
import { AlertController, ToastController } from '@ionic/angular/standalone';
import { AccountProfileService } from '@services/account-profile.service';
import { BotService } from '@services/bot.service';
import { ConfigService } from '@services/config.service';
import { MarketplaceApiService } from '@services/marketplace-api.service';
import { StrategyLibraryApiService } from '@services/strategy-library-api.service';
import { StorageService } from '@storage/storage.service';
import type { AccountPermission, StrategyValidationResult } from '@syldel/trading-shared-types';
import { BehaviorSubject, of, throwError, type Observable } from 'rxjs';
import {
  FakeMarketplaceApi,
  publishedStrategy,
} from '../../../../shared/testing/fake-marketplace-api';
import { FakeStrategyLibraryApi } from '../../../../shared/testing/fake-strategy-library-api';
import type { StrategyDocument } from '../models/strategy-document.model';
import { StrategyLibrarySyncService } from './strategy-library-sync.service';
import { StrategyLibraryService } from './strategy-library.service';
import { StrategyPublishingService } from './strategy-publishing.service';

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
describe('StrategyPublishingService', () => {
  let account: FakeStrategyLibraryApi;
  let market: FakeMarketplaceApi;
  let library: StrategyLibraryService;
  let sync: StrategyLibrarySyncService;
  let publishing: StrategyPublishingService;
  let verdict: () => Observable<StrategyValidationResult>;
  let rights: ReturnType<typeof signal<AccountPermission[]>>;
  let profileReloads: number;
  let address: ReturnType<typeof signal<string>>;
  let alerts: { header: string; message: string }[];
  let answer: string;
  let toasts: string[];
  /** Appelé quand une question s'affiche : ce qui arrive pendant que l'utilisateur la lit. */
  let whileAsked: () => void;

  beforeEach(async () => {
    account = new FakeStrategyLibraryApi();
    market = new FakeMarketplaceApi(account);
    verdict = () => of({ valid: true, issues: [] } as unknown as StrategyValidationResult);
    rights = signal<AccountPermission[]>(['strategy:publish', 'strategy:unpublish']);
    profileReloads = 0;
    address = signal('0xaaa');
    alerts = [];
    answer = 'confirm';
    whileAsked = () => {};
    vi.spyOn(console, 'error').mockImplementation(() => {});

    TestBed.configureTestingModule({
      providers: [
        { provide: StorageService, useValue: new StorageStub() },
        {
          provide: AuthService,
          useValue: {
            currentAddress: address,
            isLoggedIn: signal(true),
            ready$: new BehaviorSubject(true),
          },
        },
        { provide: ConfigService, useValue: { userServiceUrl: 'http://localhost:3010' } },
        { provide: StrategyLibraryApiService, useValue: account },
        { provide: MarketplaceApiService, useValue: market },
        { provide: BotService, useValue: { validateStrategy: () => verdict() } },
        {
          provide: AccountProfileService,
          useValue: {
            can: (permission: AccountPermission) => rights().includes(permission),
            failed: signal(false),
            profile: () => ({ username: 'rabby_01' }),
            retry: () => {},
            reload: () => (profileReloads += 1),
          },
        },
        {
          provide: AlertController,
          useValue: {
            create: async (options: { header: string; message: string }) => {
              alerts.push(options);
              whileAsked();
              return { present: async () => {}, onDidDismiss: async () => ({ role: answer }) };
            },
          },
        },
      ],
    });
    toasts = (TestBed.inject(ToastController) as unknown as { messages: string[] }).messages;
    toasts.length = 0;
    library = TestBed.inject(StrategyLibraryService);
    sync = TestBed.inject(StrategyLibrarySyncService);
    publishing = TestBed.inject(StrategyPublishingService);
    await sync.sync();
  });

  afterEach(() => vi.restoreAllMocks());

  async function strategy(description: string | null = 'Buys a breakout.') {
    const draft = await library.draft('Breakout');
    const document: StrategyDocument = description === null ? draft : { ...draft, description };
    return (await library.save(document, null)).document;
  }

  it('publishes the version the account holds, and marks the strategy', async () => {
    const document = await strategy();

    await publishing.publish(document);

    expect(market.publications).toEqual([{ strategyId: document.id, version: 1 }]);
    expect(market.listings[0]).toMatchObject({ name: 'Breakout', description: 'Buys a breakout.' });
    expect(toasts).toEqual(['“Breakout” is published as v1.']);
    expect(publishing.markOf(document.id)).toEqual({ version: 1, changed: false });
    expect(publishing.busy()).toBeNull();
  });

  it('publishes nothing without a yes', async () => {
    answer = 'cancel';
    await publishing.publish(await strategy());
    expect(alerts[0].header).toBe('Publish “Breakout”?');
    expect(market.publications).toEqual([]);
    expect(toasts).toEqual([]);
  });

  it('offers to write the missing description instead of asking the account', async () => {
    const document = await strategy(null);
    expect(await publishing.publish(document)).toBe('describe');
    answer = 'cancel';
    expect(await publishing.publish(document)).toBe('done');
    expect(market.publications).toEqual([]);
  });

  // Enregistrer sans le bot est permis, publier non : rien ne presse, et d'autres le lisent.
  it.each<[string, () => Observable<StrategyValidationResult>, RegExp]>([
    ['cannot be reached', () => throwError(() => new Error('offline')), /could not be reached/],
    [
      'refuses the rules',
      () => of({ valid: false, issues: [] } as unknown as StrategyValidationResult),
      /did not accept/,
    ],
  ])('publishes nothing when the bot %s', async (_, judge, reason) => {
    verdict = judge;
    await publishing.publish(await strategy());
    expect(toasts.at(-1)).toMatch(reason);
    expect(alerts).toEqual([]);
    expect(market.publications).toEqual([]);
  });

  it('adds a version once the strategy changed, and not before', async () => {
    const document = await strategy();
    await publishing.publish(document);
    await publishing.publish(document);
    expect(market.publications).toHaveLength(1);
    expect(toasts.at(-1)).toBe('“Breakout” is already published as it is, v1.');

    const { document: edited } = await library.save({ ...document, name: 'Breakout 2' }, document);
    expect(publishing.markOf(document.id)).toEqual({ version: 1, changed: true });
    await publishing.publish(edited);
    expect(alerts.at(-1)!.message).toContain('It replaces v1');
    expect(market.listings).toEqual([expect.objectContaining({ name: 'Breakout 2', version: 2 })]);
  });

  // L'écran montrait une version ; la synchronisation en apporte une autre, que personne n'a lue ici.
  it('does not publish what another device just wrote', async () => {
    const document = await strategy();
    await sync.sync();
    account.writeElsewhere({ ...document, description: 'Another text.' });

    await publishing.publish(document);

    expect(toasts.at(-1)).toMatch(/just changed on another device/);
    expect(market.publications).toEqual([]);
  });

  it('is refused by the account when it changed while the question was open', async () => {
    const document = await strategy();
    whileAsked = () => account.writeElsewhere({ ...document, description: 'Another text.' });

    await publishing.publish(document);

    expect(toasts.at(-1)).toMatch(/just changed on your account/);
    expect(market.listings).toEqual([]);
  });

  it('says a lost answer is not a refusal, and finds the listing it made', async () => {
    const document = await strategy();
    whileAsked = () => market.failNext(0, { stored: true });

    await publishing.publish(document);

    expect(toasts.at(-1)).toMatch(/^No confirmation that “Breakout” was published/);
    expect(publishing.markOf(document.id)).toEqual({ version: 1, changed: false });
  });

  // Aucune requête de publication n'est partie : « peut-être publiée » serait faux.
  it('leaves no doubt when the marketplace could not be read first', async () => {
    const document = await strategy();
    market.failNext(0);

    await publishing.publish(document);

    expect(toasts.at(-1)).toBe(
      '“Breakout” was not published. The user service could not be reached.',
    );
    expect(market.publications).toEqual([]);
  });

  it('reads the rights again when the account refuses one the app believed in', async () => {
    market.permissions = [];
    await publishing.publish(await strategy());
    expect(toasts.at(-1)).toMatch(/your account is not allowed to/);
    expect(profileReloads).toBe(1);
  });

  it('runs one request at a time', async () => {
    const document = await strategy();
    await Promise.all([publishing.publish(document), publishing.publish(document)]);
    expect(alerts).toHaveLength(1);
  });

  it('marks nothing for another wallet', async () => {
    const document = await strategy();
    await publishing.publish(document);
    address.set('0xbbb');
    expect(publishing.listingOf(document.id)).toBeUndefined();
  });

  it('reads no marketplace for an account that cannot publish', async () => {
    rights.set([]);
    const before = market.lists;
    await publishing.refresh();
    expect(market.lists).toBe(before);
  });

  // Le profil répond après l'ouverture de la page : sans ça, rien ne serait marqué avant d'y revenir.
  it('reads the marketplace when the right arrives', async () => {
    rights.set([]);
    TestBed.tick();
    const before = market.lists;
    rights.set(['strategy:publish']);
    TestBed.tick();
    expect(market.lists).toBe(before + 1);
  });

  describe('unpublishing', () => {
    it('withdraws the listing after a yes, and publishing again goes on from its version', async () => {
      const document = await strategy();
      await publishing.publish(document);

      answer = 'cancel';
      expect(await publishing.unpublish(market.listings[0])).toBe(false);
      expect(market.withdrawals).toEqual([]);

      answer = 'confirm';
      expect(await publishing.unpublish(market.listings[0])).toBe(true);
      expect(market.listings).toEqual([]);
      expect(publishing.markOf(document.id)).toBeNull();

      await publishing.publish(document);
      expect(toasts.at(-1)).toBe('“Breakout” is published as v2.');
    });

    it('says the listing is already gone', async () => {
      expect(await publishing.unpublish(publishedStrategy())).toBe(true);
      expect(toasts.at(-1)).toBe('“Breakout” is no longer in the marketplace.');
    });

    // Le compte rend l'état réel quand une publication passe au même instant.
    it('says so when it was published again at the same moment', async () => {
      vi.spyOn(market, 'unpublish').mockReturnValue(of(publishedStrategy({ version: 3 })));
      await publishing.unpublish(publishedStrategy());
      expect(toasts.at(-1)).toBe('“Breakout” was published again meanwhile, as v3.');
    });
  });

  it('gives the published version before a deletion, and throws without an answer', async () => {
    const document = await strategy();
    expect(await publishing.publishedVersion(document.id)).toBeNull();
    await publishing.publish(document);
    expect(await publishing.publishedVersion(document.id)).toBe(1);
    market.failNext(500);
    await expect(publishing.publishedVersion(document.id)).rejects.toBeInstanceOf(
      HttpErrorResponse,
    );
  });
});
