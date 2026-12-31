import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { ModalController } from '@ionic/angular/standalone';
import { AvailableCapitalService } from '@services/available-capital.service';
import { HyperliquidInfoService } from '@services/hyperliquid-info.service';
import { HyperliquidMarketService } from '@services/hyperliquid-market.service';
import { OrderToastService } from '@services/order-toast.service';
import type { HLPerpPositionDetail } from '@syldel/hl-shared-types';
import { Observable, of, Subject, throwError } from 'rxjs';
import { ClosePositionComponent } from './close-position.component';
import type { MarketFillOutcome } from './market-fill.util';
import { MarketOrderService } from './market-order.service';

/**
 * ============================================================================
 * Ce que la fermeture au marché dit, et sur quel ton (`docs/conventions.md`, « Un message important a une
 * seule forme »). Les calculs sont testés dans `close-position.util.spec.ts`.
 *
 * Les doubles rendent ce que les vrais rendent : la confirmation rend un ticket `{ worstPx, mid, readAt }`,
 * `send` rend une `MarketFillOutcome` et ne lève jamais.
 * ============================================================================
 */
describe('ClosePositionComponent — what it says, and in which tone', () => {
  let fixture: ComponentFixture<ClosePositionComponent>;
  let sheet: ClosePositionComponent;
  let outcome: MarketFillOutcome;
  let reread: () => Observable<number | null>;
  let readMeta: () => Observable<unknown>;

  beforeEach(() => {
    readMeta = () => of({ name: 'ETH', szDecimals: 4, maxLeverage: 25 });
  });

  /** Un long de 0,01 ETH à 2 000 : 20 $, donc une moitié vaut 10 $ et un quart 5 $. */
  function open(readOrders: () => Observable<unknown> = () => of([])): void {
    TestBed.configureTestingModule({
      providers: [
        {
          provide: ModalController,
          useValue: {
            create: () =>
              Promise.resolve({
                present: () => Promise.resolve(),
                onDidDismiss: () =>
                  Promise.resolve({
                    data: { worstPx: '1980', mid: 2000, readAt: Date.now() },
                    role: 'confirm',
                  }),
              }),
            dismiss: () => Promise.resolve(true),
          },
        },
        { provide: OrderToastService, useValue: { success: vi.fn() } },
        { provide: AvailableCapitalService, useValue: { invalidate: vi.fn() } },
        {
          provide: HyperliquidMarketService,
          useValue: { getMarketMeta: () => readMeta() },
        },
        { provide: HyperliquidInfoService, useValue: { getFrontendOpenOrders: readOrders } },
        {
          provide: MarketOrderService,
          useValue: {
            maxSlippagePct: signal(1).asReadonly(),
            loadMaxSlippage: () => Promise.resolve(),
            setMaxSlippage: vi.fn(),
            send: () => of(outcome),
            readPositionSize: () => reread(),
          },
        },
      ],
    });
    fixture = TestBed.createComponent(ClosePositionComponent);
    sheet = fixture.componentInstance;
    fixture.componentRef.setInput('position', {
      coin: 'ETH',
      szi: '0.01',
      entryPx: '1990',
      positionValue: '20',
    } as unknown as HLPerpPositionDetail);
    fixture.detectChanges();
  }

  const notices = () => {
    fixture.detectChanges();
    const host = fixture.nativeElement as HTMLElement;
    return [...host.querySelectorAll('app-notice')].map((el) => [
      el.getAttribute('data-tone'),
      el.textContent?.replace(/\s+/g, ' ').trim(),
    ]);
  };

  it('frames nothing when the whole position can be closed', () => {
    open();
    expect(notices()).toEqual([]);
    expect(sheet.canReview()).toBe(true);
  });

  it('refuses a partial close under 10 $ in red, and warns of a wide slippage in yellow', () => {
    open();
    sheet.selectPercent(25);
    expect(notices()).toEqual([['danger', expect.any(String)]]);
    expect(sheet.canReview()).toBe(false);

    sheet.selectPercent(100);
    sheet.onSlippageInput('5');
    expect(notices()).toEqual([['warning', expect.any(String)]]);
    expect(sheet.canReview()).toBe(true);
  });

  // Les TP/SL ne sont que montrés : ne pas les lire n'empêche pas de fermer.
  it('warns that the TP/SL could not be read, and still lets the position be closed', () => {
    open(() => throwError(() => new Error('connection refused')));

    expect(notices()).toEqual([
      ['warning', expect.stringContaining('The open TP/SL could not be read') as string],
    ]);
    expect(sheet.canReview()).toBe(true);
  });

  it('reports a partial close as a warning, and a refusal as an error', async () => {
    open();
    outcome = { kind: 'refused', message: 'Order has invalid price.' } as MarketFillOutcome;
    await sheet.review();
    expect(notices()).toEqual([['danger', 'Order has invalid price.']]);

    outcome = {
      kind: 'partial',
      totalSz: '0.004',
      requestedSz: '0.01',
      avgPx: '1999',
      oid: 1,
    } as unknown as MarketFillOutcome;
    await sheet.review();
    expect(notices()).toEqual([['warning', expect.stringContaining('Partially closed') as string]]);
  });

  it('shows that the position is being re-read after an unknown outcome, then that it failed', async () => {
    const reading = new Subject<number | null>();
    reread = () => reading;
    open();
    outcome = { kind: 'unknown', message: 'No answer.' } as MarketFillOutcome;
    await sheet.review();
    expect(notices()).toEqual([
      ['danger', 'No answer.'],
      ['info', 'Re-reading the position…'],
    ]);
    expect(sheet.canReview()).toBe(false);

    reading.error(new Error('timeout'));
    expect(notices()).toEqual([
      ['danger', expect.stringContaining('check it on Hyperliquid') as string],
      ['danger', 'No answer.'],
    ]);
  });

  /**
   * La raison du blocage, au-dessus du bouton (`docs/conventions.md`, « Un contrôle indisponible dit
   * pourquoi »). Une taille effacée ternissait « Review » sans un mot (jusqu'au 2026-12-31).
   */
  describe('why the close is blocked', () => {
    /** Bloqué, et une seule raison à l'écran. */
    function expectBlocked(tone: string, text: string): void {
      expect(notices()).toEqual([[tone, expect.stringContaining(text) as string]]);
      expect(sheet.canReview()).toBe(false);
    }
    const hints = () =>
      [...(fixture.nativeElement as HTMLElement).querySelectorAll('.hint')].map((el) => [
        el.classList.contains('hint--wrong'),
        el.textContent?.replace(/\s+/g, ' ').trim(),
      ]);

    // Gris : rien n'est faux, il manque une saisie. « 0 » est le début de « 0.005 ».
    it.each(['', '0'])('asks for a size when it reads "%s", without calling it wrong', (typed) => {
      open();
      sheet.onSizeInput(typed);
      expectBlocked('info', 'To close this position: enter a size.');
      expect(hints()).toEqual([]);
    });

    it('refuses more than the position, next to the field and above the button', () => {
      open();
      sheet.onSizeInput('0.02');
      expectBlocked('danger', 'at most 0.01');
      expect(hints()).toEqual([[true, 'More than the position']]);
    });

    it('asks for a max slippage once it is emptied, and gives its bounds when it is wrong', () => {
      open();
      sheet.onSlippageInput('');
      expectBlocked('info', 'To close this position: enter a max slippage.');
      expect(hints()).toEqual([[false, expect.stringContaining('%')]]);

      sheet.onSlippageInput('50');
      expectBlocked('danger', 'The max slippage must be between');
      expect(hints()).toEqual([[true, expect.stringContaining('%')]]);
    });

    it('says that the market is being read', () => {
      readMeta = () => new Subject();
      open();
      expectBlocked('info', 'Reading the market…');
    });

    // La cause est en haut, là où les pourcentages sont éteints ; au-dessus du bouton, on y renvoie.
    it('points to the cause when the market could not be read', () => {
      readMeta = () => throwError(() => new Error('timeout'));
      open();
      expect(notices()).toEqual([
        ['danger', expect.stringContaining('nothing can be sent') as string],
        ['danger', expect.stringContaining('see the message at the top') as string],
      ]);
      expect(sheet.canReview()).toBe(false);
    });
  });
});
