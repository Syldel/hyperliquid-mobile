import { ComponentFixture, TestBed } from '@angular/core/testing';
import { AlertController, ModalController, ToastController } from '@ionic/angular/standalone';
import { AvailableCapitalService } from '@services/available-capital.service';
import { BotService } from '@services/bot.service';
import { HyperliquidGatewayService } from '@services/hyperliquid-gateway.service';
import { HyperliquidInfoService } from '@services/hyperliquid-info.service';
import { HyperliquidMarketService } from '@services/hyperliquid-market.service';
import { UserService } from '@services/user.service';
import { toastElementStub } from '@shared/testing/ionic-stubs';
import type { HLFrontendOpenOrder } from '@syldel/hl-shared-types';
import { readPerpMarketMeta } from '@utils/market-meta.util';
import { Observable, of, throwError } from 'rxjs';
import { OrderFormComponent } from './order-form.component';

/**
 * Le câblage de l'avertissement du bot dans le formulaire d'ordre. Ce que l'avertissement dit est
 * éprouvé dans `bot-pair-notice.util.spec.ts` ; ici, ce que le composant lui passe : le profil, la
 * position tenue (lue ou non), la cadence, et qu'il se tait sur une modification d'ordre.
 *
 * Les doubles ne rendent que les formes que les vrais rendent (`getMe` : un `AccountProfile` dont
 * seul `tradingSettings` est lu ; `getClearinghouseState` : `assetPositions[].position`).
 */
describe('OrderFormComponent — what the bot will do with the order', () => {
  let fixture: ComponentFixture<OrderFormComponent>;
  let form: OrderFormComponent;
  let alertRole: 'confirm' | 'cancel';
  let alertCreate: ReturnType<typeof vi.fn>;
  let placeOrder: ReturnType<typeof vi.fn>;

  const BTC_META = { universe: [{ name: 'BTC', szDecimals: 5, maxLeverage: 40 }] };
  const MANAGED = {
    hyperliquid: {
      name: 'hyperliquid',
      enabled: true,
      pairs: [
        {
          name: 'BTC',
          ratio: 10,
          interval: '15',
          enabled: true,
          strategy: {
            name: 'Breakout',
            shortname: 'advanced-rules',
            exitBehavior: 'STRATEGY_SIGNAL',
            long: {
              signals: {
                enabled: true,
                entry: { type: 'logical', operator: 'AND', conditions: [] },
              },
            },
          },
        },
      ],
    },
  };

  function create(options: {
    me?: Observable<unknown>;
    positions?: Observable<unknown>;
    setup?: (component: OrderFormComponent) => void;
  }): void {
    alertRole = 'confirm';
    alertCreate = vi.fn(() =>
      Promise.resolve({
        present: () => Promise.resolve(),
        onDidDismiss: () => Promise.resolve({ role: alertRole }),
      }),
    );
    // La forme d'un ordre posé au carnet (`resting`), telle qu'Hyperliquid la rend.
    placeOrder = vi.fn(() =>
      of({
        status: 'ok',
        response: { type: 'order', data: { statuses: [{ resting: { oid: 9 } }] } },
      }),
    );
    TestBed.configureTestingModule({
      providers: [
        { provide: ModalController, useValue: { dismiss: () => Promise.resolve(true) } },
        { provide: AlertController, useValue: { create: alertCreate } },
        {
          provide: ToastController,
          useValue: { create: () => Promise.resolve(toastElementStub()) },
        },
        { provide: HyperliquidGatewayService, useValue: { placeOrder } },
        {
          provide: UserService,
          useValue: { getMe: () => options.me ?? of({ tradingSettings: MANAGED }) },
        },
        {
          provide: BotService,
          useValue: {
            passSchedules: () => [{ interval: '15', everyMinutes: 5, atSecond: 30 }],
            getExchangeFormMetadata: () => of({}),
          },
        },
        {
          provide: HyperliquidMarketService,
          useValue: {
            getMarketMeta: (coin: string) => of(readPerpMarketMeta(BTC_META as never, coin)),
            getPerpMeta: () => of(BTC_META),
            getSpotMeta: () => of({ tokens: [] }),
            resolveCoin: (name: string) => of(name),
          },
        },
        {
          provide: HyperliquidInfoService,
          useValue: {
            getClearinghouseState: () => options.positions ?? of({ assetPositions: [] }),
            getActiveAssetData: () => of(null),
          },
        },
        {
          provide: AvailableCapitalService,
          useValue: {
            invalidate: () => {},
            getAvailableCapital: () => of({ status: 'unavailable' }),
          },
        },
      ],
    });
    TestBed.overrideComponent(OrderFormComponent, {
      set: { imports: [], template: '', templateUrl: undefined, styleUrls: [] },
    });
    fixture = TestBed.createComponent(OrderFormComponent);
    form = fixture.componentInstance;
    form.defaultCoin = 'BTC';
    options.setup?.(form);
    fixture.detectChanges();
    fixture.detectChanges();
  }

  it('warns, on a flat pair the bot manages, that a limit order is cancelled at its next pass', () => {
    create({});

    const notice = form.botNotice();
    expect(notice?.tone).toBe('warning');
    expect(notice?.lines[0]).toMatch(
      /^The bot manages BTC \(15m\)\. Its next pass is at \d\d:\d\d:\d\d/,
    );
    expect(notice?.lines[1]).toMatch(/^While no position is open, it cancels every limit/);
  });

  it('names the held long, once read', () => {
    create({
      positions: of({ assetPositions: [{ position: { coin: 'BTC', szi: '0.5' } }] }),
    });

    expect(form.botNotice()?.lines.join('\n')).toContain('On your long position');
  });

  // Une position illisible n'est pas une paire à plat : la purge ne s'annonce pas comme certaine.
  it('hedges when the position could not be read', () => {
    create({ positions: throwError(() => new Error('network')) });

    expect(form.botNotice()?.lines[1]).toMatch(/^If no position is open by then/);
  });

  it('says it does not know when the profile could not be read', () => {
    create({ me: throwError(() => new Error('401')) });

    expect(form.botNotice()?.lines[0]).toContain('Whether the bot manages BTC is unknown');
  });

  it('says nothing while an existing order is modified', () => {
    create({
      setup: (component) =>
        (component.existingOrder = {
          coin: 'BTC',
          side: 'B',
          limitPx: '80000',
          sz: '0.01',
          oid: 1,
          isTrigger: false,
          reduceOnly: false,
          tif: 'Gtc',
        } as unknown as HLFrontendOpenOrder),
    });

    expect(form.botNotice()).toBeNull();
  });

  /**
   * Décidé le 2026-11-26 : ouvrir à la main sur une paire du bot se confirme ; réduire ou fermer,
   * jamais. Ce que la confirmation dit est éprouvé dans `bot-pair-notice.util.spec.ts` ; ici, qu'un
   * ordre limite l'attend, et qu'un « non » n'envoie rien.
   */
  describe('the confirmation before opening on a pair the bot trades', () => {
    /** Les microtâches de l'alerte : création, présentation, fermeture. */
    async function flush(): Promise<void> {
      for (let i = 0; i < 10; i++) await Promise.resolve();
    }

    function fillLimitBuy(): void {
      form.sz.set('0.001');
      form.limitPx.set('80000');
      fixture.detectChanges();
    }

    it('sends nothing when the answer is no', async () => {
      create({});
      fillLimitBuy();
      alertRole = 'cancel';

      form.submit();
      await flush();

      expect(alertCreate).toHaveBeenCalledTimes(1);
      expect(alertCreate.mock.calls[0][0]).toMatchObject({
        header: 'The bot trades BTC',
        buttons: [
          { text: 'Cancel', role: 'cancel' },
          { text: 'Place', role: 'confirm' },
        ],
      });
      expect(placeOrder).not.toHaveBeenCalled();
    });

    it('sends the order once confirmed', async () => {
      create({});
      fillLimitBuy();

      form.submit();
      await flush();

      expect(placeOrder).toHaveBeenCalledTimes(1);
      expect(placeOrder.mock.calls[0][0]).toMatchObject({ assetName: 'BTC', isBuy: true });
    });

    // Le geste d'urgence, quand le bot est arrêté ou en panne : rien ne s'interpose.
    it('sends a reduce-only order at once, without asking', () => {
      create({});
      fillLimitBuy();
      form.reduceOnly.set(true);

      form.submit();

      expect(alertCreate).not.toHaveBeenCalled();
      expect(placeOrder).toHaveBeenCalledTimes(1);
    });

    it('sends at once, without asking, an order that only reduces the held position', () => {
      create({
        positions: of({ assetPositions: [{ position: { coin: 'BTC', szi: '-0.5' } }] }),
      });
      fillLimitBuy();

      form.submit();

      expect(alertCreate).not.toHaveBeenCalled();
      expect(placeOrder).toHaveBeenCalledTimes(1);
    });

    it('asks, saying it does not know, when the profile could not be read', async () => {
      create({ me: throwError(() => new Error('401')) });
      fillLimitBuy();
      alertRole = 'cancel';

      form.submit();
      await flush();

      expect(alertCreate.mock.calls[0][0]).toMatchObject({ header: 'Does the bot trade BTC?' });
      expect(placeOrder).not.toHaveBeenCalled();
    });
  });
});
