import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { AuthService } from '@auth/auth.service';
import { AlertController, ToastController } from '@ionic/angular/standalone';
import { MarketplaceApiService } from '@services/marketplace-api.service';
import type { PublishedStrategy } from '@syldel/trading-shared-types';
import {
  FakeMarketplaceApi,
  publishedStrategy,
} from '../../../../../shared/testing/fake-marketplace-api';
import { FakeStrategyLibraryApi } from '../../../../../shared/testing/fake-strategy-library-api';
import type { ImportOutcome } from '../../domain/marketplace.util';
import type { StrategyDocument } from '../../models/strategy-document.model';
import { MarketplaceImportService } from '../../services/marketplace-import.service';
import { StrategyLibraryService } from '../../services/strategy-library.service';
import { StrategyPublishingService } from '../../services/strategy-publishing.service';
import { MarketplaceTabComponent } from './marketplace-tab.component';

/**
 * L'écran ne doit ni faire passer un échec pour une marketplace vide, ni importer deux fois par
 * accident. L'import lui-même est éprouvé dans `marketplace-import.service.spec.ts`.
 */
describe('MarketplaceTabComponent', () => {
  let fixture: ComponentFixture<MarketplaceTabComponent>;
  let api: FakeMarketplaceApi;
  let loggedIn: ReturnType<typeof signal<boolean>>;
  let documents: ReturnType<typeof signal<StrategyDocument[]>>;
  let imported: PublishedStrategy[];
  let outcome: ImportOutcome;
  let alertRole: string;
  let alerts: { message: string }[];
  let toasts: string[];
  let canUnpublish: ReturnType<typeof signal<boolean>>;
  let unpublishAnswers: boolean;
  const listing = publishedStrategy();

  beforeEach(() => {
    api = new FakeMarketplaceApi(new FakeStrategyLibraryApi());
    api.listings = [listing];
    loggedIn = signal(true);
    documents = signal<StrategyDocument[]>([]);
    imported = [];
    outcome = { kind: 'imported' };
    alertRole = 'cancel';
    canUnpublish = signal(false);
    unpublishAnswers = true;
    alerts = [];
    vi.spyOn(console, 'error').mockImplementation(() => {});

    TestBed.configureTestingModule({
      providers: [
        { provide: MarketplaceApiService, useValue: api },
        {
          provide: StrategyPublishingService,
          useValue: { canUnpublish, busy: signal(null), unpublish: async () => unpublishAnswers },
        },
        { provide: AuthService, useValue: { isLoggedIn: loggedIn, currentAddress: signal('0xa') } },
        {
          provide: StrategyLibraryService,
          useValue: { documents, load: async () => documents() },
        },
        {
          provide: MarketplaceImportService,
          useValue: {
            importCopy: async (asked: PublishedStrategy) => {
              imported.push(asked);
              return outcome;
            },
          },
        },
        {
          provide: AlertController,
          useValue: {
            create: async (options: { message: string }) => {
              alerts.push(options);
              return {
                present: async () => {},
                onDidDismiss: async () => ({ role: alertRole }),
              };
            },
          },
        },
      ],
    });
    toasts = (TestBed.inject(ToastController) as unknown as { messages: string[] }).messages;
    toasts.length = 0;
    fixture = TestBed.createComponent(MarketplaceTabComponent);
  });

  afterEach(() => vi.restoreAllMocks());

  async function settle(): Promise<string> {
    // Le chargement n'est pas suivi par `whenStable` : un tour de boucle le laisse finir.
    for (let i = 0; i < 3; i++) {
      fixture.detectChanges();
      await new Promise((resolve) => setTimeout(resolve));
    }
    return (fixture.nativeElement as HTMLElement).textContent!.replace(/\s+/g, ' ');
  }

  const copy = (): StrategyDocument => ({
    id: 'st_copy',
    name: 'Breakout',
    block: listing.block,
    createdAt: 1,
    updatedAt: 1,
    schemaVersion: 2,
    forkedFrom: {
      publishedId: listing.publishedId,
      version: 1,
      name: 'Breakout',
      author: 'rabby_01',
    },
  });

  // Le droit vaut pour toute fiche : c'est aussi le seul chemin vers celle d'une stratégie supprimée.
  it('offers to unpublish any listing to an account that may, and to no other', async () => {
    expect(await settle()).not.toContain('Unpublish');
    canUnpublish.set(true);
    expect(await settle()).toContain('Unpublish');
  });

  it('reads the marketplace again after an unpublication, not after a cancel', async () => {
    await settle();
    const before = api.lists;
    unpublishAnswers = false;
    await fixture.componentInstance.unpublish(listing);
    await settle();
    expect(api.lists).toBe(before);
    unpublishAnswers = true;
    await fixture.componentInstance.unpublish(listing);
    await settle();
    expect(api.lists).toBe(before + 1);
  });

  it('shows what a strategy is, who published it, and that nobody checked it', async () => {
    const text = await settle();
    expect(text).toContain('Breakout v1 by rabby_01 · Dec 3, 2026');
    expect(text).toContain('Buys a breakout.');
    expect(text).toContain('Draft — no rule yet');
    expect(text).toContain('Nobody has checked these strategies');
    expect(text).not.toContain('In your library');
  });

  it('marks a strategy as soon as its copy reaches the library', async () => {
    await settle();
    documents.set([copy()]);
    expect(await settle()).toContain('In your library: v1');
  });

  it('warns about a strategy built with a newer version of the app', async () => {
    api.listings = [publishedStrategy({ schemaVersion: 99 })];
    expect(await settle()).toContain('Built with a newer version of the app');
  });

  it('asks the account nothing without a token, and reads it once one arrives', async () => {
    loggedIn.set(false);
    expect(await settle()).toContain('Sign in to see the strategies published');
    expect(api.lists).toBe(0);

    loggedIn.set(true);
    expect(await settle()).toContain('Buys a breakout.');
  });

  it('says "nothing is published" only when the account said so', async () => {
    api.listings = [];
    expect(await settle()).toContain('Nothing is published yet.');

    api.failNext(0);
    fixture.componentInstance.reload();
    const failed = await settle();
    expect(failed).toContain('The user service could not be reached.');
    expect(failed).toContain('The marketplace could not be read.');
    expect(failed).not.toContain('Nothing is published yet.');
    expect(failed).toContain('Retry');
  });

  it('keeps the list on screen when a refresh fails, and says it failed', async () => {
    await settle();
    api.failNext(503);
    fixture.componentInstance.reload();
    const text = await settle();
    expect(text).toContain('Buys a breakout.');
    expect(text).toContain('answered 503');
  });

  it('offers to sign in, not to retry, when the token is refused', async () => {
    api.failNext(401);
    const text = await settle();
    expect(text).toContain('Your session has expired.');
    expect(text).toContain('Sign in');
    expect(text).not.toContain('Retry');
  });

  it('imports a strategy the user does not have without a question', async () => {
    await settle();
    await fixture.componentInstance.importListing(listing);
    expect(alerts).toEqual([]);
    expect(imported).toEqual([listing]);
    expect(toasts.at(-1)).toContain('is in your library');
  });

  it('imports once for two taps', async () => {
    await settle();
    await Promise.all([
      fixture.componentInstance.importListing(listing),
      fixture.componentInstance.importListing(listing),
    ]);
    expect(imported).toHaveLength(1);
    expect(fixture.componentInstance.importing().size).toBe(0);
  });

  it.each([
    ['cancel', 0],
    ['confirm', 1],
  ])('asks before a second copy: %s', async (role, count) => {
    documents.set([copy()]);
    alertRole = role;
    await fixture.componentInstance.importListing(listing);
    expect(alerts[0].message).toContain('already has a copy of v1');
    expect(imported).toHaveLength(count);
    expect(fixture.componentInstance.importing().size).toBe(0);
  });

  // Vider la liste sans prévenir la mise en page laisserait un écran blanc (vu le 2026-10-14).
  it('reads the marketplace again when the strategy is no longer published', async () => {
    await settle();
    api.listings = [];
    outcome = { kind: 'gone' };
    await fixture.componentInstance.importListing(listing);
    expect(await settle()).toContain('Nothing is published yet.');
    expect(toasts.at(-1)).toContain('no longer published');
  });

  it('folds a long description until it is asked for', async () => {
    api.listings = [publishedStrategy({ description: 'word '.repeat(60).trim() })];
    expect(await settle()).toContain('More');
    const folded = () => (fixture.nativeElement as HTMLElement).querySelector('.folded');
    expect(folded()).not.toBeNull();

    fixture.componentInstance.toggle(listing.publishedId);
    expect(await settle()).toContain('Less');
    expect(folded()).toBeNull();
  });
});
