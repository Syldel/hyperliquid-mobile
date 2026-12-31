import { FakeLibrary } from '@shared/testing/fake-library';
import { HttpErrorResponse } from '@angular/common/http';
import { TestBed } from '@angular/core/testing';
import { AuthService } from '@auth/auth.service';
import { AlertController, ModalController, ToastController } from '@ionic/angular/standalone';
import { BotService } from '@services/bot.service';
import { HyperliquidMarketService } from '@services/hyperliquid-market.service';
import { PairsApiService } from '@services/pairs-api.service';
import { UserService } from '@services/user.service';
import type { AccountProfile, PairDocument, PairRecord } from '@syldel/trading-shared-types';
import { FakePairsApi, pairRecord } from '@shared/testing/fake-pairs-api';
import { firstValueFrom, of, Subject, delayWhen } from 'rxjs';
import { BotStrategiesPage, type ToggleElement } from './bot-strategies.page';
import { describeSaveFailure } from './domain/save-failure.util';

/**
 * Ce que ce fichier garde : **les paires s'écrivent une par une, à la version lue, et l'écran ne montre que ce
 * que le compte a rangé** (étape 5a, 2026-12-01).
 *
 * Avant, chaque geste réécrivait tout `tradingSettings` d'un bloc, une seconde plus tard, depuis la copie
 * chargée : un appareil effaçait sans un mot ce qu'un autre venait de régler, l'interrupteur montrait un état
 * que le compte n'avait pas encore, et une seule erreur avait suffi à couper toutes les sauvegardes suivantes.
 * C'est l'écran qui arme les paires du bot : la défaillance muette y coûte une position prise sur une
 * configuration que l'utilisateur croit enregistrée.
 *
 * Le compte est joué par `FakePairsApi`, copié de `nest-mongo-user` (versions, `409`, corps des refus).
 */
const BRENT: PairDocument = {
  name: 'xyz:BRENTOIL',
  ratio: 5,
  interval: '240',
  enabled: false,
  strategy: {
    name: 'Basic HMA 9X21',
    shortname: 'advanced-rules',
    exitBehavior: 'STRATEGY_SIGNAL',
  },
};
const BTC: PairDocument = { name: 'BTC', ratio: 10, interval: '60', enabled: true };

const BRENT_ID = 'pr_00000000000000000000000a';
const BTC_ID = 'pr_00000000000000000000000b';

describe('BotStrategiesPage — writing the pairs one at a time', () => {
  let page: BotStrategiesPage;
  let fake: FakePairsApi;
  let toasts: { messages: string[] };
  let alerts: { header?: string; message?: string }[];
  let alertRoles: string[];
  let modalAnswer: { data: unknown; role: string };

  beforeEach(async () => {
    fake = new FakePairsApi(
      [pairRecord(BRENT, { id: BRENT_ID }), pairRecord(BTC, { id: BTC_ID })],
      { hyperliquid: false },
    );
    alerts = [];
    alertRoles = [];
    modalAnswer = { data: undefined, role: 'cancel' };

    TestBed.configureTestingModule({
      providers: [
        ...new FakeLibrary().providers,
        { provide: PairsApiService, useValue: fake },
        {
          provide: UserService,
          useValue: {
            // `/auth/me` assemble les paires du compte dans `tradingSettings`, sans version.
            getMe: () =>
              of({
                tradingSettings: {
                  hyperliquid: { enabled: fake.exchanges['hyperliquid'], pairs: [BRENT, BTC] },
                },
              }),
          },
        },
        {
          provide: BotService,
          useValue: {
            exitBehaviorLabels: () => ({}),
            strategiesByExchange: () => null,
            getExchangeFormMetadata: () => of({}),
            validateStrategy: () => of({ valid: true, issues: [] }),
          },
        },
        {
          provide: HyperliquidMarketService,
          useValue: { getPerpDexs: () => of([]), getPerpMeta: () => of({ universe: [] }) },
        },
        { provide: AuthService, useValue: { isLoggedIn: () => true } },
      ],
    });

    toasts = TestBed.inject(ToastController) as unknown as typeof toasts;
    toasts.messages.length = 0;

    // Une alerte qui répond ce que le scénario lui dit, dans l'ordre ; « annuler » sinon.
    (TestBed.inject(AlertController) as unknown as { create: unknown }).create = async (options: {
      header?: string;
      message?: string;
    }) => {
      alerts.push(options);
      const role = alertRoles.shift() ?? 'cancel';
      return { present: async () => {}, onDidDismiss: async () => ({ role }) };
    };
    (TestBed.inject(ModalController) as unknown as { create: unknown }).create = async () => ({
      present: async () => {},
      onDidDismiss: async () => modalAnswer,
    });

    page = TestBed.runInInjectionContext(() => new BotStrategiesPage());
    page.onLoaded(await firstValueFrom(page.fetchFn()));
  });

  const shown = (id: string) => page.records().find((record) => record.id === id);
  const stored = (id: string) => fake.records.find((record) => record.id === id);
  const refusal = (status: number, message?: string) =>
    new HttpErrorResponse({ status, statusText: 'Error', error: message ? { message } : null });
  /** Les messages rouges de la page, comme elle les dit. */
  const failures = () => [...page.saveFailures().values()].map(describeSaveFailure);
  const reload = async () => page.onLoaded(await firstValueFrom(page.fetchFn()));

  it('shows the pairs of the collection, with their version', () => {
    expect(page.botEntries()).toEqual([
      {
        key: 'hyperliquid',
        onAccount: true,
        value: { enabled: false, pairs: fake.records },
      },
    ]);
    expect(page.unmigratedPairs()).toEqual([]);
  });

  describe('switching a pair', () => {
    it('writes the pair at the version it read, and shows what the account stored', async () => {
      const toggle: ToggleElement = { checked: true };

      await page.onPairToggle(shown(BRENT_ID)!, true, toggle);

      expect(fake.writes).toEqual([
        {
          method: 'PUT',
          id: BRENT_ID,
          body: { pair: { ...BRENT, enabled: true }, expectedVersion: 1 },
        },
      ]);
      expect(shown(BRENT_ID)).toEqual(stored(BRENT_ID));
      expect(shown(BRENT_ID)).toMatchObject({ enabled: true, version: 2 });
      expect(toggle.checked).toBe(true);
      expect(toasts.messages).toEqual([]);
    });

    // Le compte refuse un champ qu'il ne range pas : l'`id` et la version de l'écran ne partent jamais dans le
    // corps. Le double les refuserait avec le contrôle même du serveur (`UNKNOWN_FIELD`).
    it('never sends the fields only the account writes', async () => {
      await page.onPairToggle(shown(BTC_ID)!, false);

      const sent = (fake.writes[0].body as { pair: object }).pair;
      for (const field of ['id', 'exchange', 'version', 'createdAt', 'storedAt']) {
        expect(sent).not.toHaveProperty(field);
      }
      expect(stored(BTC_ID)?.enabled).toBe(false);
    });

    it('puts the switch back and says why when the account refuses', async () => {
      fake.failNext(refusal(400, 'The pair is refused.'));
      // L'interrupteur a déjà basculé sous le doigt ; la valeur liée, elle, n'a pas changé.
      const toggle: ToggleElement = { checked: true };

      await page.onPairToggle(shown(BRENT_ID)!, true, toggle);

      expect(toggle.checked).toBe(false);
      expect(shown(BRENT_ID)).toMatchObject({ enabled: false, version: 1 });
      expect(failures()).toEqual([
        {
          title: 'xyz:BRENTOIL was not turned on',
          detail: 'The pair is refused. It is still disabled on the account.',
        },
      ]);
    });

    // Un toast de 5 secondes, seul, laissait croire coupée une paire que le bot trade encore.
    it('keeps the failure on the pair, and nowhere else, until the account stores a write of it', async () => {
      fake.failNext(refusal(0));
      await page.onPairToggle(shown(BTC_ID)!, false);
      expect([...page.saveFailures().keys()]).toEqual([BTC_ID]);
      expect(toasts.messages).toEqual([]);

      await page.onPairToggle(shown(BRENT_ID)!, true);
      expect([...page.saveFailures().keys()]).toEqual([BTC_ID]);

      await page.onPairToggle(shown(BTC_ID)!, false);
      expect(failures()).toEqual([]);
    });

    // La coupure peut suivre l'écriture : dire « rien n'a changé » serait une affirmation sans preuve.
    it('says it does not know when the account gave no answer, then settles it on the next read', async () => {
      fake.failNext(refusal(0));
      await page.onPairToggle(shown(BTC_ID)!, false);
      expect(failures()[0].title).toBe('No confirmation that BTC was turned off');

      await reload();
      expect(failures()).toEqual([
        {
          title: 'BTC was not turned off',
          detail:
            'No connection, or the server did not answer. It is still enabled on the account.',
        },
      ]);

      fake.changeElsewhere(BTC_ID, { enabled: false });
      await reload();
      expect(failures()).toEqual([]);
      expect(shown(BTC_ID)?.enabled).toBe(false);
    });

    it('drops the failure once a conflict has shown what the account holds', async () => {
      fake.failNext(refusal(0));
      await page.onPairToggle(shown(BTC_ID)!, false);
      fake.changeElsewhere(BTC_ID, { ratio: 20 });
      alertRoles = ['cancel'];

      await page.onPairToggle(shown(BTC_ID)!, false);

      expect(alerts).toHaveLength(1);
      expect(failures()).toEqual([]);
    });

    // La régression de l'ancien tuyau : une erreur terminait l'abonnement, et tout geste suivant partait dans le
    // vide. Chaque geste fait désormais sa propre requête.
    it('keeps writing after a refusal', async () => {
      fake.failNext(refusal(500));
      await page.onPairToggle(shown(BRENT_ID)!, true);
      fake.failNext(refusal(500));
      await page.onPairToggle(shown(BRENT_ID)!, true);
      await page.onPairToggle(shown(BRENT_ID)!, true);

      expect(fake.writes).toHaveLength(3);
      expect(shown(BRENT_ID)?.enabled).toBe(true);
    });

    // Un second geste pendant l'écriture partirait sur la version déjà dépassée, et se ferait refuser.
    it('greys the switch while its write is in flight', async () => {
      const gate = new Subject<void>();
      const replace = fake.replace.bind(fake);
      fake.replace = (...args) => replace(...args).pipe(delayWhen(() => gate));

      const done = page.onPairToggle(shown(BRENT_ID)!, true);
      expect(page.isPending(BRENT_ID)).toBe(true);
      expect(page.isPending(BTC_ID)).toBe(false);

      gate.next();
      await done;
      expect(page.isPending(BRENT_ID)).toBe(false);
    });
  });

  describe('a pair changed on another device', () => {
    it('shows what differs, and takes theirs when asked', async () => {
      fake.changeElsewhere(BRENT_ID, { ratio: 9 });
      alertRoles = ['cancel'];
      const toggle: ToggleElement = { checked: true };

      await page.onPairToggle(shown(BRENT_ID)!, true, toggle);

      expect(alerts[0].header).toBe('xyz:BRENTOIL changed on the account');
      expect(alerts[0].message).toBe(
        'Ratio: 9% on the account, 5% here. Disabled on the account, enabled here.',
      );
      expect(fake.writes).toHaveLength(1);
      expect(shown(BRENT_ID)).toEqual(stored(BRENT_ID));
      expect(shown(BRENT_ID)).toMatchObject({ ratio: 9, enabled: false, version: 2 });
      expect(toggle.checked).toBe(false);
    });

    it('writes mine over the version the account holds when asked', async () => {
      fake.changeElsewhere(BRENT_ID, { ratio: 9 });
      alertRoles = ['confirm'];

      await page.onPairToggle(shown(BRENT_ID)!, true);

      expect(
        fake.writes.map((w) => (w.body as { expectedVersion: number }).expectedVersion),
      ).toEqual([1, 2]);
      expect(stored(BRENT_ID)).toMatchObject({ ratio: 5, enabled: true, version: 3 });
      expect(shown(BRENT_ID)).toEqual(stored(BRENT_ID));
    });

    it('drops a pair deleted elsewhere unless asked to add it again', async () => {
      fake.deleteElsewhere(BRENT_ID);
      alertRoles = ['cancel'];

      await page.onPairToggle(shown(BRENT_ID)!, true);

      expect(alerts[0].header).toBe('xyz:BRENTOIL is no longer on the account');
      expect(shown(BRENT_ID)).toBeUndefined();
      expect(fake.writes.map((w) => w.method)).toEqual(['PUT']);
    });

    it('adds a pair deleted elsewhere back, with my content, when asked', async () => {
      fake.deleteElsewhere(BRENT_ID);
      alertRoles = ['confirm'];

      await page.onPairToggle(shown(BRENT_ID)!, true);

      expect(fake.writes.map((w) => w.method)).toEqual(['PUT', 'POST']);
      const added = fake.records.find((record) => record.name === 'xyz:BRENTOIL');
      expect(added).toMatchObject({ enabled: true, version: 1 });
      expect(page.records()).toContainEqual(added);
    });
  });

  describe('removing a pair', () => {
    it('asks first, and removes nothing when cancelled', async () => {
      await page.deletePair(shown(BTC_ID)!);

      expect(alerts[0].header).toBe('Remove BTC?');
      // Activée : le bot cesse de l'exécuter, et ça se dit avant.
      expect(alerts[0].message).toBe(
        'BTC and its strategy copy leave the account, and the bot stops running the pair from ' +
          'its next pass. This cannot be undone.',
      );
      expect(fake.writes).toEqual([]);
      expect(shown(BTC_ID)).toBeDefined();
    });

    // Vu dans le navigateur le 2026-12-01 : `/auth/me`, lu au chargement, nomme encore la paire supprimée ; recalculé
    // sur la liste locale, l'avis la disait « non migrée », exécutée par le bot. Un diagnostic faux.
    it('does not call a pair removed here unmigrated', async () => {
      alertRoles = ['destructive'];

      await page.deletePair(shown(BTC_ID)!);

      expect(shown(BTC_ID)).toBeUndefined();
      expect(page.unmigratedPairs()).toEqual([]);
    });

    it('removes the pair at the version it read once confirmed', async () => {
      alertRoles = ['destructive'];

      await page.deletePair(shown(BTC_ID)!);

      expect(fake.writes).toEqual([{ method: 'DELETE', id: BTC_ID, body: { expectedVersion: 1 } }]);
      expect(stored(BTC_ID)).toBeUndefined();
      expect(shown(BTC_ID)).toBeUndefined();
    });

    it('keeps the pair and says so when the account did not remove it', async () => {
      fake.failNext(refusal(400, 'The pair is refused.'));
      alertRoles = ['destructive', 'destructive'];

      await page.deletePair(shown(BTC_ID)!);
      expect(shown(BTC_ID)).toBeDefined();
      expect(page.isPending(BTC_ID)).toBe(false);
      expect(failures()[0].title).toBe('BTC was not removed');

      await page.deletePair(shown(BTC_ID)!);
      expect(failures()).toEqual([]);
    });

    it('says so when the pair was already removed elsewhere', async () => {
      fake.deleteElsewhere(BTC_ID);
      alertRoles = ['destructive'];

      await page.deletePair(shown(BTC_ID)!);

      expect(shown(BTC_ID)).toBeUndefined();
      expect(toasts.messages).toEqual(['BTC was already removed from the account.']);
    });

    it('asks again, saying what changed, before removing a pair changed elsewhere', async () => {
      fake.changeElsewhere(BTC_ID, { ratio: 20 });
      alertRoles = ['destructive', 'cancel'];

      await page.deletePair(shown(BTC_ID)!);

      expect(alerts[1].message).toBe('Ratio: 20% on the account, 10% here. Remove it anyway?');
      expect(stored(BTC_ID)).toBeDefined();
      expect(shown(BTC_ID)).toEqual(stored(BTC_ID));
    });

    it('removes a pair changed elsewhere on the second yes, at its new version', async () => {
      fake.changeElsewhere(BTC_ID, { ratio: 20 });
      alertRoles = ['destructive', 'destructive'];

      await page.deletePair(shown(BTC_ID)!);

      expect(fake.writes.map((w) => w.body)).toEqual([
        { expectedVersion: 1 },
        { expectedVersion: 2 },
      ]);
      expect(stored(BTC_ID)).toBeUndefined();
      expect(shown(BTC_ID)).toBeUndefined();
    });
  });

  describe('switching an exchange', () => {
    it('writes the switch, and nothing else', async () => {
      const toggle: ToggleElement = { checked: true };

      await page.onExchangeToggle('hyperliquid', true, toggle);

      expect(fake.writes).toEqual([
        { method: 'PATCH', id: 'hyperliquid', body: { enabled: true } },
      ]);
      expect(page.botEntries()[0].value.enabled).toBe(true);
      expect(toggle.checked).toBe(true);
    });

    it('puts the switch back and says why when the account refuses', async () => {
      fake.failNext(refusal(503));
      const toggle: ToggleElement = { checked: true };

      await page.onExchangeToggle('hyperliquid', true, toggle);

      expect(toggle.checked).toBe(false);
      expect(page.botEntries()[0].value.enabled).toBe(false);
      expect([...page.saveFailures().keys()]).toEqual(['exchange:hyperliquid']);
      expect(failures()).toEqual([
        {
          title: 'No confirmation that Hyperliquid was turned on',
          detail:
            'The server answered with an error (503). The account may hold either state: ' +
            'pull down to read it again.',
        },
      ]);

      await page.onExchangeToggle('hyperliquid', true, toggle);
      expect(failures()).toEqual([]);
    });
  });

  describe('adding and editing', () => {
    const ETH: PairDocument = { name: 'ETH', ratio: 3, interval: '15', enabled: false };

    it('lists an added pair once the account has stored it', async () => {
      modalAnswer = { data: { exchangeKey: 'hyperliquid', pair: ETH }, role: 'confirm' };

      await page.openAddModal();

      const added = fake.records.find((record) => record.name === 'ETH');
      expect(added).toMatchObject({ ...ETH, version: 1 });
      expect(page.records().at(-1)).toEqual(added);
    });

    it('says why the account refuses an added pair, and lists nothing', async () => {
      modalAnswer = { data: { exchangeKey: 'other', pair: ETH }, role: 'confirm' };

      await page.openAddModal();

      expect(page.addFailures().map(describeSaveFailure)).toEqual([
        { title: 'ETH was not added', detail: 'The account has no exchange "other".' },
      ]);
      expect(page.records()).toHaveLength(2);
    });

    it('drops the failure of an added pair once a second try has stored it', async () => {
      modalAnswer = { data: { exchangeKey: 'hyperliquid', pair: ETH }, role: 'confirm' };
      fake.failNext(refusal(0));
      await page.openAddModal();
      expect(page.addFailures()).toHaveLength(1);

      await page.openAddModal();

      expect(page.addFailures()).toEqual([]);
    });

    it('writes an edited pair in place of the one opened', async () => {
      modalAnswer = {
        data: { exchangeKey: 'hyperliquid', pair: { ...BTC, ratio: 15 } },
        role: 'confirm',
      };

      await page.openEditModal('hyperliquid', shown(BTC_ID)!);

      expect(fake.writes[0]).toMatchObject({ method: 'PUT', id: BTC_ID });
      expect(shown(BTC_ID)).toMatchObject({ ratio: 15, version: 2 });
    });

    // La modale a été ouverte sur la version 1 ; le basculement fait entre-temps l'a portée en 2. Écrire le
    // contenu de la modale sur la version 2 effacerait ce basculement sans un mot : il part sur la version lue,
    // et le compte le refuse.
    it('writes at the version the modal was opened on, not a later one', async () => {
      const opened = shown(BRENT_ID)!;
      await page.onPairToggle(opened, true);
      modalAnswer = {
        data: { exchangeKey: 'hyperliquid', pair: { ...BRENT, ratio: 7 } },
        role: 'confirm',
      };
      alertRoles = ['cancel'];

      await page.openEditModal('hyperliquid', opened);

      expect(
        fake.writes.map((w) => (w.body as { expectedVersion: number }).expectedVersion),
      ).toEqual([1, 1]);
      expect(alerts[0].message).toBe(
        'Ratio: 5% on the account, 7% here. Enabled on the account, disabled here.',
      );
      expect(stored(BRENT_ID)).toMatchObject({ ratio: 5, enabled: true, version: 2 });
    });

    // Le compte range une paire sous son exchange : la déplacer se ferait refuser.
    it('refuses to move a pair to another exchange, and writes nothing', async () => {
      modalAnswer = { data: { exchangeKey: 'other', pair: BTC }, role: 'confirm' };

      await page.openEditModal('hyperliquid', shown(BTC_ID)!);

      expect(fake.writes).toEqual([]);
      expect(failures()).toEqual([
        {
          title: 'BTC was not changed',
          detail:
            'A pair cannot move from hyperliquid to other: remove it, then add it on other. ' +
            'The account still holds the previous settings.',
        },
      ]);
    });
  });
});

describe('BotStrategiesPage — an account whose pairs are not migrated yet', () => {
  it('names the pairs the account still serves from the previous place', async () => {
    const legacy: PairRecord[] = [];
    TestBed.configureTestingModule({
      providers: [
        ...new FakeLibrary().providers,
        { provide: PairsApiService, useValue: new FakePairsApi(legacy) },
        {
          provide: UserService,
          useValue: {
            getMe: () =>
              of({
                tradingSettings: {
                  hyperliquid: {
                    enabled: true,
                    pairs: [{ name: 'ETH', ratio: 3, interval: '15', enabled: true }],
                  },
                },
              } as unknown as AccountProfile),
          },
        },
        {
          provide: BotService,
          useValue: {
            exitBehaviorLabels: () => ({}),
            strategiesByExchange: () => null,
            getExchangeFormMetadata: () => of({}),
          },
        },
        {
          provide: HyperliquidMarketService,
          useValue: { getPerpDexs: () => of([]), getPerpMeta: () => of({ universe: [] }) },
        },
        { provide: AuthService, useValue: { isLoggedIn: () => true } },
      ],
    });
    const page = TestBed.runInInjectionContext(() => new BotStrategiesPage());

    page.onLoaded(await firstValueFrom(page.fetchFn()));

    expect(page.unmigratedPairs()).toEqual(['hyperliquid/ETH']);
  });
});
