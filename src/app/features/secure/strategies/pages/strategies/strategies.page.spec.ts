import { TestBed } from '@angular/core/testing';
import { AuthService } from '@auth/auth.service';
import { PairsApiService } from '@services/pairs-api.service';
import {
  ActionSheetController,
  AlertController,
  ModalController,
  ToastController,
} from '@ionic/angular/standalone';
import { NEVER, of, throwError, type Observable } from 'rxjs';
import { WatchlistService } from '../../../watchlist/services/watchlist.service';
import type { StrategyRef, WatchlistItem } from '../../../watchlist/models/watchlist-item.model';

/** Un chart de la watchlist tel que `WatchlistService.load` le rend. */
function watchlistChart(coin: string, strategyRefs: StrategyRef[]): WatchlistItem {
  return {
    coin,
    interval: '1h',
    addedAt: 1,
    updatedAt: 1,
    schemaVersion: 1,
    layout: { activeIndicators: [], strategyRefs, expressionRefs: [] },
  };
}
import type { StrategyDocument } from '../../models/strategy-document.model';
import { StrategyLibrarySyncService } from '../../services/strategy-library-sync.service';
import { StrategyLibraryService } from '../../services/strategy-library.service';
import { StrategyPublishingService } from '../../services/strategy-publishing.service';
import { StrategiesPage, importSummary } from './strategies.page';

/**
 * La page est testée pour un seul point : ce qu'elle fait quand la
 * bibliothèque **refuse** d'écrire.
 *
 * `persist` levait jadis en silence (aucun wallet sélectionné) et rendait la
 * main comme si de rien n'était. Maintenant qu'elle lève, ne rien attraper
 * ferait pire que l'ancien défaut : une promesse rejetée, un geste sans effet,
 * et aucun message. Une suppression qui paraît avoir eu lieu se refait.
 */
const document: StrategyDocument = {
  id: 'st_1',
  name: 'Breakout',
  block: { exitBehavior: 'STRATEGY_SIGNAL' },
  createdAt: 1,
  updatedAt: 1,
  schemaVersion: 1,
};

/**
 * La synchronisation a ses propres specs (`strategy-library-sync.service.spec.ts`) : ici, elle
 * n'a jamais rien fait, et la page ne montre que la bibliothèque locale.
 */
const SYNC_AT_REST = {
  provide: StrategyLibrarySyncService,
  useValue: {
    phase: () => ({ kind: 'idle' }),
    problems: () => new Map(),
    missing: () => [],
    sync: async () => {},
  },
};

/** Un compte sans le droit de publier, et rien à lui dans la marketplace. */
const NO_RIGHT = {
  canPublish: () => false,
  canUnpublish: () => false,
  rightsUnknown: () => false,
  busy: () => null,
  markOf: () => null,
  refresh: async () => {},
  publishedVersion: async () => null as number | null,
};
const NOT_PUBLISHING = { provide: StrategyPublishingService, useValue: NO_RIGHT };

/** Ce que la confirmation d'une suppression lit : aucune paire, aucun chart. */
const NOTHING_LINKED = [
  { provide: PairsApiService, useValue: { list: () => of([]) } },
  { provide: WatchlistService, useValue: { load: async () => [] } },
];

/** Une alerte à laquelle l'utilisateur répond « Delete ». */
const DELETE_CONFIRMED = {
  provide: AlertController,
  useValue: {
    create: async () => ({
      present: async () => {},
      onDidDismiss: async () => ({ role: 'destructive' }),
    }),
  },
};

describe('StrategiesPage when the library refuses to write', () => {
  let page: StrategiesPage;
  let toastCtrl: { messages: string[] };
  let libraryFails: boolean;
  let sheetRole: string;

  beforeEach(() => {
    libraryFails = false;
    sheetRole = 'cancel';

    TestBed.configureTestingModule({
      providers: [
        SYNC_AT_REST,
        NOT_PUBLISHING,
        {
          provide: StrategyLibraryService,
          useValue: {
            library: () => null,
            documents: () => [],
            load: async () => [],
            entryOf: () => undefined,
            draft: async () => {
              if (libraryFails) throw new Error('no wallet');
              return document;
            },
            duplicate: async () => {
              if (libraryFails) throw new Error('no wallet');
              return document;
            },
            remove: async () => {
              if (libraryFails) throw new Error('no wallet');
              return true;
            },
          },
        },
        { provide: AuthService, useValue: { isLoggedIn: () => true } },
        ...NOTHING_LINKED,
        DELETE_CONFIRMED,
        {
          // Le double d'Ionic rend toujours le rôle `cancel` : on le remplace
          // pour pouvoir jouer un choix réel dans la feuille d'actions.
          provide: ActionSheetController,
          useValue: {
            create: async () => ({
              present: async () => {},
              onDidDismiss: async () => ({ role: sheetRole }),
            }),
          },
        },
      ],
    });

    toastCtrl = TestBed.inject(ToastController) as unknown as typeof toastCtrl;
    toastCtrl.messages.length = 0;

    page = TestBed.runInInjectionContext(() => new StrategiesPage());
  });

  it('says so when a strategy cannot be created', async () => {
    libraryFails = true;

    await page.create();

    expect(toastCtrl.messages.at(-1)).toMatch(/could not be written/i);
  });

  it('says so when a deletion cannot be written', async () => {
    libraryFails = true;
    sheetRole = 'destructive';

    await page.openActions(document, new Event('click'));

    expect(toastCtrl.messages.at(-1)).toMatch(/could not be written/i);
  });

  // Le chemin normal ne doit pas se mettre à crier pour autant.
  it('stays quiet when the write goes through', async () => {
    sheetRole = 'duplicate';

    await page.openActions(document, new Event('click'));

    expect(toastCtrl.messages).toEqual([]);
  });
});

/**
 * Le second point, trouvé à l'usage le 2026-10-14 : une stratégie créée dans
 * une bibliothèque **vide** n'apparaissait qu'après un tirer-pour-rafraîchir.
 *
 * La page écrivait dans son propre signal pendant que `RefreshableLayoutComponent`
 * gardait le sien, et c'est la mise en page qui décide d'afficher « No strategy
 * yet » ou le contenu projeté. La liste était donc bien construite, sous un
 * `@if` resté faux.
 *
 * D'où un test qui **monte** la page avec sa vraie mise en page : la version
 * sans DOM de ce fichier ne pouvait pas voir le défaut, puisqu'il naît de la
 * rencontre des deux copies.
 */
describe('StrategiesPage after a write', () => {
  const stored: StrategyDocument[] = [];
  let sheetRole: string;

  beforeEach(() => {
    stored.length = 0;
    sheetRole = 'cancel';

    TestBed.configureTestingModule({
      imports: [StrategiesPage],
      providers: [
        SYNC_AT_REST,
        NOT_PUBLISHING,
        {
          provide: StrategyLibraryService,
          useValue: {
            library: () => null,
            documents: () => [...stored],
            load: async () => [...stored],
            entryOf: () => undefined,
            draft: async () => document,
            duplicate: async () => {
              stored.push(document);
              return document;
            },
            remove: async () => {
              stored.length = 0;
              return true;
            },
          },
        },
        {
          provide: ActionSheetController,
          useValue: {
            create: async () => ({
              present: async () => {},
              onDidDismiss: async () => ({ role: sheetRole }),
            }),
          },
        },
        ...NOTHING_LINKED,
        DELETE_CONFIRMED,
        // La mise en page injecte le service d'authentification pour un écran
        // que celui-ci n'utilise pas (`requiresAuth` reste faux).
        { provide: AuthService, useValue: { isLoggedIn: () => true } },
      ],
    });
  });

  async function mount(): Promise<{
    host: HTMLElement;
    page: StrategiesPage;
    settle: () => Promise<void>;
  }> {
    const fixture = TestBed.createComponent(StrategiesPage);
    const settle = async () => {
      await fixture.whenStable();
      fixture.detectChanges();
      await fixture.whenStable();
      fixture.detectChanges();
    };
    await settle();
    return { host: fixture.nativeElement as HTMLElement, page: fixture.componentInstance, settle };
  }

  it('shows the first strategy without waiting for a pull-to-refresh', async () => {
    const { host, page, settle } = await mount();

    expect(host.textContent).toContain('No strategy yet');

    // La stratégie est rangée par le builder, pendant que la page l'attend.
    const modalCtrl = TestBed.inject(ModalController);
    const open = vi.spyOn(modalCtrl, 'create').mockImplementationOnce(async () => {
      stored.push(document);
      return { present: async () => {}, onDidDismiss: async () => ({}) } as never;
    });
    await page.create();
    await settle();

    // Ouverte comme déjà rangée, son premier « Save » la croirait supprimée ailleurs.
    const props = open.mock.calls[0][0].componentProps as { isNew: () => boolean };
    expect(props.isNew()).toBe(true);
    expect(host.querySelectorAll('ion-item')).toHaveLength(1);
    expect(host.textContent).toContain('Breakout');
    expect(host.textContent).not.toContain('No strategy yet');
  });

  it('says the library is empty again once the last strategy is deleted', async () => {
    // Le même défaut en miroir : la liste vidée laissait un écran blanc, sans
    // le message d'absence, parce que la mise en page croyait avoir des données.
    stored.push(document);
    const { host, page, settle } = await mount();

    // Le double d'Ionic rend toujours `cancel` : on joue la suppression.
    sheetRole = 'destructive';
    await page.openActions(document, new Event('click'));
    await settle();

    expect(host.querySelectorAll('ion-item')).toHaveLength(0);
    expect(host.textContent).toContain('No strategy yet');
  });

  // Sans jeton, les onglets restent : sinon on ne pourrait plus revenir à sa bibliothèque.
  it('opens the marketplace and comes back, without the create button in between', async () => {
    stored.push(document);
    TestBed.overrideProvider(AuthService, {
      useValue: { isLoggedIn: () => false, currentAddress: () => null },
    });
    const { host, page, settle } = await mount();

    page.tab.set('marketplace');
    await settle();
    expect(host.textContent).toContain('Sign in to see the strategies published');
    expect(host.querySelectorAll('ion-segment-button')).toHaveLength(2);
    expect(host.querySelector('ion-fab')).toBeNull();

    page.tab.set('library');
    await settle();
    expect(host.textContent).toContain('Breakout');
    expect(host.querySelector('ion-fab')).not.toBeNull();
  });

  /**
   * Monté pour une autre raison : une copie de la marketplace prend le nom publié, et un auteur
   * qui importe sa propre fiche voyait deux « Breakout » que rien ne distinguait (mesuré le
   * 2026-12-03). L'origine, sous le nom, les distingue.
   */
  it('tells a marketplace copy apart from its source, which shares its name', async () => {
    stored.push(document, {
      ...document,
      id: 'st_copy',
      forkedFrom: {
        publishedId: 'pub_5b0e7c1a-2f3d-4e8b-9a6c-1d2e3f4a5b6c',
        version: 2,
        name: 'Breakout',
        author: 'rabby_01',
      },
    });

    const { host } = await mount();

    const origins = [...host.querySelectorAll('ion-item')].map(
      (item) => item.querySelector('.origin')?.textContent?.trim() ?? null,
    );
    expect(origins).toEqual([null, 'From “Breakout” v2 by rabby_01']);
  });
});

/**
 * Supprimer gagne tous les appareils et ne se défait pas dans l'app. Un seul appui dans la feuille
 * d'actions suffisait.
 */
describe('StrategiesPage deleting a strategy', () => {
  let page: StrategiesPage;
  let removed: StrategyDocument[];
  let removeAnswers: boolean;
  let alerts: { header: string; message: string }[];
  let answer: string;
  let loggedIn: boolean;
  let pairs: () => Observable<unknown>;
  let charts: WatchlistItem[];
  let toastCtrl: { messages: string[] };

  beforeEach(() => {
    // Comme le vrai service : des documents entiers, la configuration dans `layout`, et un chart
    // sans stratégie a une liste vide, jamais absente.
    charts = [
      watchlistChart('SOL', [{ strategyId: 'st_1', visible: true }]),
      watchlistChart('DOGE', []),
    ];
    removed = [];
    removeAnswers = true;
    alerts = [];
    answer = 'destructive';
    loggedIn = true;
    pairs = () =>
      of([
        { name: 'xyz:BRENTOIL', provenance: { strategyId: 'st_1', version: 1, name: 'Breakout' } },
        { name: 'ETH', provenance: { strategyId: 'st_other', version: 1, name: 'Other' } },
        { name: 'BTC' },
      ]);

    TestBed.configureTestingModule({
      providers: [
        SYNC_AT_REST,
        NOT_PUBLISHING,
        {
          provide: StrategyLibraryService,
          useValue: {
            library: () => null,
            load: async () => [],
            entryOf: () => ({ document, base: 2, pending: 'none' }),
            remove: async (read: StrategyDocument) => {
              removed.push(read);
              return removeAnswers;
            },
          },
        },
        { provide: PairsApiService, useValue: { list: () => pairs() } },
        {
          provide: WatchlistService,
          useValue: { load: async () => charts },
        },
        {
          provide: ActionSheetController,
          useValue: {
            create: async () => ({
              present: async () => {},
              onDidDismiss: async () => ({ role: 'destructive' }),
            }),
          },
        },
        {
          provide: AlertController,
          useValue: {
            create: async (options: { header: string; message: string }) => {
              alerts.push(options);
              return {
                present: async () => {},
                onDidDismiss: async () => ({ role: answer }),
              };
            },
          },
        },
        { provide: AuthService, useValue: { isLoggedIn: () => loggedIn } },
      ],
    });

    toastCtrl = TestBed.inject(ToastController) as unknown as typeof toastCtrl;
    toastCtrl.messages.length = 0;
    page = TestBed.runInInjectionContext(() => new StrategiesPage());
  });

  afterEach(() => vi.useRealTimers());

  it('names what it touches, and only the pairs and charts of this strategy', async () => {
    await page.openActions(document, new Event('click'));

    expect(alerts[0].header).toBe('Delete “Breakout”?');
    expect(alerts[0].message.split('\n')).toEqual([
      'It is deleted from your account and your other devices too. This cannot be undone.',
      'Bot pairs made from it (xyz:BRENTOIL) keep their own copy: nothing changes for the bot.',
      'Charts that lose it: SOL.',
    ]);
    expect(removed).toEqual([document]);
  });

  // Un chart venu d'un build plus récent n'est pas lu : il peut montrer la stratégie.
  it('does not name the charts when one of them comes from a newer build', async () => {
    charts = [...charts, { ...watchlistChart('ETH', []), schemaVersion: 2 }];

    await page.openActions(document, new Event('click'));

    expect(alerts[0].message.split('\n').at(-1)).toBe('Charts that show it lose it.');
  });

  it.each(['cancel', 'backdrop'])('deletes nothing on %s', async (role) => {
    answer = role;
    await page.openActions(document, new Event('click'));
    expect(removed).toEqual([]);
  });

  it('asks the account nothing without a token, and stays true without the names', async () => {
    loggedIn = false;
    pairs = () => {
      throw new Error('must not be called');
    };
    await page.openActions(document, new Event('click'));
    expect(alerts[0].message).toContain('Bot pairs made from it keep their own copy');
  });

  it.each([
    ['refuses', () => throwError(() => new Error('offline'))],
    ['never answers', () => NEVER],
  ])('still asks, without the names, when the account %s', async (_, answers) => {
    vi.useFakeTimers();
    pairs = answers;

    const deletion = page.openActions(document, new Event('click'));
    await vi.advanceTimersByTimeAsync(2_000);
    await deletion;

    expect(alerts[0].message).toContain('Bot pairs made from it keep their own copy');
    expect(removed).toHaveLength(1);
  });

  describe('a strategy that may be published', () => {
    const lastLine = () => alerts[0].message.split('\n').at(-1);
    const publishedVersion = (answers: () => Promise<number | null>) =>
      Object.assign(TestBed.inject(StrategyPublishingService), { publishedVersion: answers });
    afterEach(() => publishedVersion(NO_RIGHT.publishedVersion));

    it('says what is published survives the deletion', async () => {
      publishedVersion(async () => 2);
      await page.openActions(document, new Event('click'));
      expect(lastLine()).toBe('It stays in the marketplace as v2 until it is unpublished there.');
    });

    it.each<[string, () => Promise<number | null>]>([
      ['refuses', () => Promise.reject(new Error('offline'))],
      ['never answers', () => new Promise(() => {})],
    ])('still warns when the marketplace %s', async (_, answers) => {
      vi.useFakeTimers();
      publishedVersion(answers);
      const deletion = page.openActions(document, new Event('click'));
      await vi.advanceTimersByTimeAsync(2_000);
      await deletion;
      expect(lastLine()).toMatch(/^If it is published/);
    });
  });

  it('says so when the strategy changed on another device in the meantime', async () => {
    removeAnswers = false;
    await page.openActions(document, new Event('click'));
    expect(toastCtrl.messages.at(-1)).toContain('was not deleted');
  });
});

/** Quel geste le menu offre, selon le droit du compte et ce qui est déjà publié (étape 5e2c). */
describe('StrategiesPage publishing a strategy', () => {
  let sheet: { subHeader?: string; buttons: { text: string; role: string }[] };
  let sheetRole: string;
  let opened: number;
  let calls: string[];
  let publishAnswers: 'done' | 'describe';

  async function openMenu(publishing: Partial<Record<keyof typeof NO_RIGHT, unknown>>) {
    const listing = { publishedId: 'pub_a' };
    TestBed.configureTestingModule({
      providers: [
        SYNC_AT_REST,
        {
          provide: StrategyPublishingService,
          useValue: {
            ...NO_RIGHT,
            listingOf: () => listing,
            publish: async (asked: StrategyDocument) => {
              calls.push(`publish ${asked.id}`);
              return publishAnswers;
            },
            unpublish: async (asked: typeof listing) =>
              calls.push(`unpublish ${asked.publishedId}`),
            ...publishing,
          },
        },
        {
          provide: StrategyLibraryService,
          useValue: { library: () => null, load: async () => [], entryOf: () => undefined },
        },
        { provide: AuthService, useValue: { isLoggedIn: () => true } },
        ...NOTHING_LINKED,
        {
          provide: ActionSheetController,
          useValue: {
            create: async (options: typeof sheet) => {
              sheet = options;
              return { present: async () => {}, onDidDismiss: async () => ({ role: sheetRole }) };
            },
          },
        },
      ],
    });
    const page = TestBed.runInInjectionContext(() => new StrategiesPage());
    vi.spyOn(page, 'openBuilder').mockImplementation(async () => {
      opened += 1;
    });
    await page.openActions(document, new Event('click'));
    return sheet.buttons.map((button) => button.text);
  }

  beforeEach(() => {
    sheetRole = 'cancel';
    opened = 0;
    calls = [];
    publishAnswers = 'done';
  });

  const BOTH = { canPublish: () => true, canUnpublish: () => true };
  const REST = ['Duplicate', 'Copy as JSON', 'Delete', 'Cancel'];

  it.each([
    ['an account without the right', {}, REST],
    ['a strategy never published', BOTH, ['Publish', ...REST]],
    [
      'a strategy changed since it was published',
      { ...BOTH, markOf: () => ({ version: 1, changed: true }) },
      ['Publish the changes', 'Unpublish', ...REST],
    ],
    [
      'a strategy published as it is',
      { ...BOTH, markOf: () => ({ version: 1, changed: false }) },
      ['Unpublish', ...REST],
    ],
  ])('offers what fits %s', async (_, publishing, buttons) => {
    expect(await openMenu(publishing)).toEqual(buttons);
    expect(sheet.subHeader).toBeUndefined();
  });

  // Un compte illisible se lirait sinon comme un compte sans droit.
  it('says why publishing is not offered when the rights could not be read', async () => {
    expect(await openMenu({ rightsUnknown: () => true })).toEqual(REST);
    expect(sheet.subHeader).toMatch(/could not be read/);
  });

  it('publishes the strategy, and opens it when its description is missing', async () => {
    sheetRole = 'publish';
    await openMenu(BOTH);
    expect([calls, opened]).toEqual([['publish st_1'], 0]);
    TestBed.resetTestingModule();
    publishAnswers = 'describe';
    await openMenu(BOTH);
    expect(opened).toBe(1);
  });

  it('unpublishes the listing of the strategy', async () => {
    sheetRole = 'unpublish';
    await openMenu({ ...BOTH, markOf: () => ({ version: 1, changed: false }) });
    expect(calls).toEqual(['unpublish pub_a']);
  });
});

/**
 * Le troisième point : **ce qui entre par le presse-papier ne doit ni écraser,
 * ni disparaître en silence.**
 *
 * La bibliothèque vit en stockage local et n'a pas d'autre copie. Un import
 * vient d'un texte étranger — écrit par une IA, recollé d'un autre appareil —
 * et c'est exactement le moment où un écrasement coûte le travail de
 * l'utilisateur, et où un abandon muet lui fait croire que tout est passé.
 */
describe('StrategiesPage importing from the clipboard', () => {
  let page: StrategiesPage;
  let toastCtrl: { messages: string[] };
  let written: StrategyDocument[][];
  let pasted: string | null;
  let alertRole: string;

  const stored: StrategyDocument = {
    id: 'st_1',
    name: 'Breakout',
    block: { exitBehavior: 'STRATEGY_SIGNAL' },
    createdAt: 1,
    updatedAt: 1,
    schemaVersion: 1,
  };

  beforeEach(() => {
    written = [];
    pasted = null;
    alertRole = 'confirm';

    TestBed.configureTestingModule({
      providers: [
        SYNC_AT_REST,
        NOT_PUBLISHING,
        {
          provide: StrategyLibraryService,
          useValue: {
            library: () => null,
            documents: () => [stored],
            load: async () => [stored],
            importMissing: async (documents: StrategyDocument[]) => {
              written.push(documents);
              return documents;
            },
          },
        },
        {
          provide: AlertController,
          useValue: {
            create: async () => ({
              present: async () => {},
              onDidDismiss: async () => ({
                data: pasted === null ? undefined : { values: { json: pasted } },
                role: alertRole,
              }),
            }),
          },
        },
        { provide: AuthService, useValue: { isLoggedIn: () => true } },
      ],
    });

    toastCtrl = TestBed.inject(ToastController) as unknown as typeof toastCtrl;
    toastCtrl.messages.length = 0;

    page = TestBed.runInInjectionContext(() => new StrategiesPage());
    page.documents.set([stored]);
  });

  it('writes a strategy whose id is free, and says so', async () => {
    pasted = JSON.stringify({ id: 'st_2', name: 'Fresh', rules: { long: {} } });

    await page.pasteImport();

    expect(written[0]?.map((d) => d.id)).toEqual(['st_2']);
    expect(toastCtrl.messages.at(-1)).toContain('1 imported');
  });

  it('never overwrites a stored strategy that shares an id', async () => {
    /**
     * Le cas qui coûte cher : même `id`, contenu différent. L'entrant devient
     * une copie, et le document en bibliothèque n'est pas réécrit.
     */
    pasted = JSON.stringify({ id: 'st_1', name: 'Breakout rewritten', rules: { short: {} } });

    await page.pasteImport();

    expect(written[0]).toHaveLength(1);
    expect(written[0]?.[0]?.id).not.toBe('st_1');
    expect(written[0]?.[0]?.name).toContain('(imported)');
    expect(toastCtrl.messages.at(-1)).toContain('their id was taken');
  });

  it('writes nothing when the paste is already in the library', async () => {
    pasted = JSON.stringify(stored);

    await page.pasteImport();

    expect(written).toEqual([]);
    expect(toastCtrl.messages.at(-1)).toContain('already there');
  });

  it('names what it refused instead of counting it out', async () => {
    // « 1 imported » tout court laisserait chercher ce qu'est devenue l'autre.
    pasted = JSON.stringify([{ id: 'st_3', name: 'Good', rules: {} }, { name: 'No rules' }]);

    await page.pasteImport();

    expect(toastCtrl.messages.at(-1)).toContain('1 imported');
    expect(toastCtrl.messages.at(-1)).toContain('carries neither a block nor rules');
  });

  it('says the clipboard held no JSON rather than staying quiet', async () => {
    pasted = 'definitely not json';

    await page.pasteImport();

    expect(written).toEqual([]);
    expect(toastCtrl.messages.at(-1)).toContain('does not contain valid JSON');
  });

  it('does nothing at all when the alert is dismissed', async () => {
    alertRole = 'cancel';
    pasted = JSON.stringify({ id: 'st_4', name: 'Ignored', rules: {} });

    await page.pasteImport();

    expect(written).toEqual([]);
    expect(toastCtrl.messages).toEqual([]);
  });

  it('says so when the library cannot be written', async () => {
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        SYNC_AT_REST,
        NOT_PUBLISHING,
        {
          provide: StrategyLibraryService,
          useValue: {
            library: () => null,
            documents: () => [],
            load: async () => [],
            importMissing: async () => {
              throw new Error('no wallet');
            },
          },
        },
        {
          provide: AlertController,
          useValue: {
            create: async () => ({
              present: async () => {},
              onDidDismiss: async () => ({
                data: { values: { json: JSON.stringify({ name: 'X', rules: {} }) } },
                role: 'confirm',
              }),
            }),
          },
        },
        { provide: AuthService, useValue: { isLoggedIn: () => true } },
      ],
    });
    const failing = TestBed.inject(ToastController) as unknown as typeof toastCtrl;
    failing.messages.length = 0;
    const brokenPage = TestBed.runInInjectionContext(() => new StrategiesPage());

    await brokenPage.pasteImport();

    expect(failing.messages.at(-1)).toContain('could not be written');
  });
});

describe('importSummary', () => {
  const decision = (outcome: 'added' | 'copied' | 'already-present', originDropped = false) => ({
    document: {
      id: 'x',
      name: 'n',
      block: { exitBehavior: 'NEVER' as const },
      createdAt: 0,
      updatedAt: 0,
      schemaVersion: 1,
    },
    outcome,
    originalName: 'n',
    originDropped,
  });

  it('counts each outcome apart, because they are not the same news', () => {
    const line = importSummary(
      [decision('added'), decision('copied'), decision('already-present')],
      [],
    );

    expect(line).toContain('1 imported');
    expect(line).toContain('1 kept as a copy');
    expect(line).toContain('1 already there');
  });

  // « Copy as JSON » exporte l'origine d'une copie ; recollée, elle n'est pas gardée — c'est la
  // règle, et elle se dit.
  it('says how many pasted copies came in without their marketplace origin', () => {
    expect(importSummary([decision('added', true)], [])).toBe(
      '1 imported, 1 without its marketplace origin.',
    );
    expect(importSummary([decision('added', true), decision('copied', true)], [])).toContain(
      '2 without their marketplace origin',
    );
  });

  it('says nothing of an origin when none was dropped', () => {
    expect(importSummary([decision('added')], [])).toBe('1 imported.');
  });

  it('keeps the refusals verbatim rather than summing them', () => {
    expect(importSummary([], ['Entry 2 has no name.'])).toContain('Entry 2 has no name.');
  });

  it('says plainly when nothing came in', () => {
    expect(importSummary([], [])).toBe('Nothing imported.');
  });
});
