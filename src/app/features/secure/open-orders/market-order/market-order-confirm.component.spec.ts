import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { ModalController } from '@ionic/angular/standalone';
import type { HLL2BookResponse, HLPerpMetaAndCtx } from '@syldel/hl-shared-types';
import { NEVER, Observable, of, throwError } from 'rxjs';
import { MarketOrderConfirmComponent } from './market-order-confirm.component';
import { MarketOrderService } from './market-order.service';
import {
  MARKET_SNAPSHOT_MAX_AGE_MS,
  readMarketSnapshot,
  type SnapshotReading,
} from './market-snapshot.util';

/**
 * ============================================================================
 * La confirmation ne presse pas : Confirm reste actif quand la lecture vieillit, et la RELIT. L'ordre
 * ne part sans nouveau geste que si les chiffres tiennent (`figureChanges`, testé à part) ; sinon
 * rien ne part et les changements sont dits.
 *
 * Le double de `readSnapshot` rend ce que le vrai rend : une `SnapshotReading`, construite par la
 * vraie `readMarketSnapshot` sur un carnet et un contexte de la forme d'Hyperliquid.
 * ============================================================================
 */

/** Un carnet BTC profond autour de `mid` : un verdict OK pour 0,001. */
function readingAt(mid: number, readAt: number) {
  const book: HLL2BookResponse = {
    coin: 'BTC',
    time: readAt,
    levels: [
      [{ px: String(mid - 1), sz: '50', n: 10 }],
      [{ px: String(mid + 1), sz: '50', n: 10 }],
    ],
  };
  const metaAndCtx = [
    {
      universe: [{ name: 'BTC', szDecimals: 5, maxLeverage: 40, marginTableId: 56 }],
      marginTables: [],
    },
    [
      {
        markPx: String(mid),
        oraclePx: String(mid),
        dayNtlVlm: '2000000000',
        funding: '0.0000125',
        midPx: String(mid),
      },
    ],
  ] as unknown as HLPerpMetaAndCtx;
  return readMarketSnapshot('BTC', book, metaAndCtx, readAt);
}

describe('MarketOrderConfirmComponent — freshness', () => {
  let fixture: ComponentFixture<MarketOrderConfirmComponent>;
  let sheet: MarketOrderConfirmComponent;
  let dismiss: ReturnType<typeof vi.fn>;
  let readSnapshot: ReturnType<typeof vi.fn>;
  /** Le mid que la prochaine lecture rendra. */
  let nextMid: number;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-11-12T12:00:00Z'));
    nextMid = 73000;
    dismiss = vi.fn(() => Promise.resolve(true));
    readSnapshot = vi.fn(() => of(readingAt(nextMid, Date.now())));

    TestBed.configureTestingModule({
      providers: [
        { provide: ModalController, useValue: { dismiss } },
        {
          provide: MarketOrderService,
          useValue: {
            maxSlippagePct: signal(1).asReadonly(),
            readSnapshot,
            takerRate: () => of({ rate: 0.00045, status: 'read' }),
          },
        },
      ],
    });
    TestBed.overrideComponent(MarketOrderConfirmComponent, {
      set: { imports: [], template: '', templateUrl: undefined, styleUrls: [] },
    });
    fixture = TestBed.createComponent(MarketOrderConfirmComponent);
    sheet = fixture.componentInstance;
    fixture.componentRef.setInput('coin', 'BTC');
    fixture.componentRef.setInput('isBuy', true);
    fixture.componentRef.setInput('sz', '0.001');
    fixture.componentRef.setInput('szDecimals', 5);
    fixture.componentRef.setInput('actionLabel', 'Long');
    fixture.detectChanges();
  });

  afterEach(() => {
    fixture.destroy();
    vi.useRealTimers();
  });

  // Un doigt déjà en route ne valide pas des chiffres qui viennent d'apparaître.
  it('keeps Confirm inactive for a moment after the figures appear', () => {
    expect(sheet.canConfirm()).toBe(false);
    vi.advanceTimersByTime(1000);
    expect(sheet.canConfirm()).toBe(true);
  });

  it('sends a fresh reading at once, without reading again', () => {
    vi.advanceTimersByTime(1000);
    sheet.confirm();
    expect(readSnapshot).toHaveBeenCalledTimes(1);
    expect(dismiss).toHaveBeenCalledWith(
      expect.objectContaining({ worstPx: '73730', mid: 73000 }),
      'confirm',
    );
  });

  // Le cœur du changement : vieillir n'empêche plus de confirmer.
  it('keeps Confirm active once the reading is old', () => {
    vi.advanceTimersByTime(MARKET_SNAPSHOT_MAX_AGE_MS + 1000);
    expect(sheet.stale()).toBe(true);
    expect(sheet.canConfirm()).toBe(true);
  });

  it('re-reads an old reading on Confirm, and sends when the figures held', () => {
    vi.advanceTimersByTime(MARKET_SNAPSHOT_MAX_AGE_MS + 1000);
    nextMid = 73010; // le plafond bouge de 0,014 % : sous la tolérance.
    sheet.confirm();
    expect(readSnapshot).toHaveBeenCalledTimes(2);
    expect(dismiss).toHaveBeenCalledWith(
      expect.objectContaining({ mid: 73010, readAt: Date.now() }),
      'confirm',
    );
  });

  it('sends nothing when the re-read moved the worst price, and says what changed', () => {
    vi.advanceTimersByTime(MARKET_SNAPSHOT_MAX_AGE_MS + 1000);
    nextMid = 73500; // + 0,68 %.
    sheet.confirm();
    expect(dismiss).not.toHaveBeenCalled();
    expect(sheet.changes().map((c) => c.id)).toEqual(['worst-price']);
    expect(sheet.canConfirm()).toBe(false);

    // Les nouveaux chiffres lus, un second geste les envoie.
    vi.advanceTimersByTime(1000);
    sheet.confirm();
    expect(dismiss).toHaveBeenCalledWith(expect.objectContaining({ mid: 73500 }), 'confirm');
  });
});

describe('MarketOrderConfirmComponent — what it says, and in which tone', () => {
  let fixture: ComponentFixture<MarketOrderConfirmComponent>;
  let readSnapshot: ReturnType<typeof vi.fn>;

  function open(answer: Observable<SnapshotReading>, inputs: Record<string, unknown> = {}): void {
    readSnapshot = vi.fn(() => answer);
    TestBed.configureTestingModule({
      providers: [
        { provide: ModalController, useValue: { dismiss: vi.fn() } },
        {
          provide: MarketOrderService,
          useValue: {
            maxSlippagePct: signal(1).asReadonly(),
            readSnapshot,
            takerRate: () => of({ rate: 0.00045, status: 'read' }),
          },
        },
      ],
    });
    fixture = TestBed.createComponent(MarketOrderConfirmComponent);
    const all = { coin: 'BTC', isBuy: true, sz: '0.001', szDecimals: 5, actionLabel: 'Long' };
    for (const [name, value] of Object.entries({ ...all, ...inputs })) {
      fixture.componentRef.setInput(name, value);
    }
    fixture.detectChanges();
  }

  const host = () => fixture.nativeElement as HTMLElement;
  const notices = () =>
    [...host().querySelectorAll('app-notice')].map((el) => [
      el.getAttribute('data-tone'),
      el.textContent?.replace(/\s+/g, ' ').trim(),
    ]);

  it('says it is reading the book', () => {
    open(NEVER);
    expect(notices()).toEqual([['info', 'Reading the order book…']]);
  });

  it.each<[string, Observable<SnapshotReading>, string]>([
    ['failed', throwError(() => new Error('connection refused')), 'Could not read the market'],
    [
      'gave no price',
      of({ status: 'unavailable', reason: 'The book is empty.' }),
      'The book is empty.',
    ],
  ])('offers to read again, in one message, when the reading %s', (_case, answer, text) => {
    open(answer);
    expect(notices()).toEqual([['danger', expect.stringContaining(text) as string]]);

    host().querySelector<HTMLElement>('app-notice ion-button')?.click();
    expect(readSnapshot).toHaveBeenCalledTimes(2);
  });

  // Réduire ou fermer continue le résumé ; retourner la position est un risque.
  it('frames an order that flips the position, not one that closes it', () => {
    open(NEVER, { positionEffect: { kind: 'closes', text: 'Closes your short.' } });
    expect(host().querySelector('.effect')?.textContent).toContain('Closes your short.');
    expect(notices().map(([tone]) => tone)).toEqual(['info']);

    fixture.componentRef.setInput('positionEffect', { kind: 'flips', text: 'Flips your short.' });
    fixture.detectChanges();
    expect(host().querySelector('.effect')).toBeNull();
    expect(notices()[0]).toEqual(['warning', 'Flips your short.']);
  });
});
