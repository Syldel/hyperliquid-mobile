import { ComponentFixture, TestBed } from '@angular/core/testing';
import { HyperliquidGatewayService } from '@services/hyperliquid-gateway.service';
import { HyperliquidInfoService } from '@services/hyperliquid-info.service';
import { OrderToastService } from '@services/order-toast.service';
import type {
  HLFrontendOpenOrder,
  HLPerpMetaAndCtx,
  HLPerpPositionDetail,
} from '@syldel/hl-shared-types';
import { of, throwError } from 'rxjs';
import { TrailingStopFormComponent } from './trailing-stop-form.component';

/**
 * ============================================================================
 * Ce que la feuille Trail dit, et sur quel ton. Les textes sont testés avec leurs calculs
 * (`trailing-stop-entry`, `-coverage`, `-replace`) ; ici, la règle de `docs/conventions.md`, « Un message
 * important a une seule forme » : ce que l'ordre va faire reste du texte, et prend le cadre quand il
 * devient un risque.
 * ============================================================================
 */
describe('TrailingStopFormComponent — what it says, and in which tone', () => {
  let fixture: ComponentFixture<TrailingStopFormComponent>;
  let sheet: TrailingStopFormComponent;
  let orders: HLFrontendOpenOrder[];

  /** Un trailing déjà posé sur la paire : la forme mesurée dans `trailing-stop-view.util.spec.ts`. */
  const trailing = (oid: number, sz: string) =>
    ({
      coin: 'BTC',
      oid,
      sz,
      side: 'A',
      reduceOnly: true,
      isTrigger: true,
      orderType: 'Trailing Stop Market',
      triggerCondition: 'Activation immediate, retracement 10%, best 100000',
      triggerPx: '90000',
    }) as unknown as HLFrontendOpenOrder;

  beforeEach(() => (orders = []));

  /** Un long de 0,01 BTC, le marqué à 100 000. */
  function open(inputs: Record<string, unknown> = {}, readOrders = () => of(orders)): void {
    TestBed.configureTestingModule({
      providers: [
        {
          provide: HyperliquidInfoService,
          useValue: {
            getMetaAndAssetCtxs: () =>
              of([
                { universe: [{ name: 'BTC', szDecimals: 5, maxLeverage: 40 }] },
                [{ markPx: '100000' }],
              ] as unknown as HLPerpMetaAndCtx),
            getFrontendOpenOrders: readOrders,
          },
        },
        { provide: HyperliquidGatewayService, useValue: {} },
        { provide: OrderToastService, useValue: {} },
      ],
    });
    fixture = TestBed.createComponent(TrailingStopFormComponent);
    sheet = fixture.componentInstance;
    fixture.componentRef.setInput('position', {
      coin: 'BTC',
      szi: '0.01',
      entryPx: '99000',
      positionValue: '1000',
    } as unknown as HLPerpPositionDetail);
    for (const [name, value] of Object.entries(inputs)) fixture.componentRef.setInput(name, value);
    fixture.detectChanges();
  }

  function trail(sz: string, pct: string): void {
    sheet.sz.set(sz);
    sheet.retracement.set(pct);
    fixture.detectChanges();
  }

  const clean = (el: Element) => el.textContent?.replace(/\s+/g, ' ').trim() ?? '';
  const host = () => fixture.nativeElement as HTMLElement;
  const notices = () =>
    [...host().querySelectorAll('app-notice')].map((el) => [
      el.getAttribute('data-tone'),
      clean(el),
    ]);
  const facts = () => [...host().querySelectorAll('.fact')].map(clean);

  it('describes a sound trailing stop in plain text, without a frame', () => {
    open();
    trail('0.01', '10');

    expect(facts()).toEqual([expect.stringContaining('its stop starts at 90000')]);
    expect(notices()).toEqual([]);
  });

  it('frames a wrong size as an error, under its field', () => {
    open();
    trail('0.02', '10');

    expect(notices()).toEqual([
      ['danger', expect.stringContaining('larger than the position') as string],
    ]);
  });

  // 0,0001 × 90 000 = 9 $ : l'ordre partirait, et serait refusé en se déclenchant.
  it('frames a stop worth under 10 $ as a risk: it can still be sent', () => {
    open();
    trail('0.0001', '10');

    expect(notices()).toEqual([
      ['warning', expect.stringContaining('under the 10 $ minimum') as string],
    ]);
    expect(sheet.canReview()).toBe(true);
  });

  it('keeps the coverage in plain text until it exceeds the position', () => {
    orders = [trailing(1, '0.005')];
    open();
    trail('0.005', '10');
    expect(facts().join()).toContain('(100 %).');
    expect(notices()).toEqual([]);

    trail('0.01', '10');
    expect(facts().join()).not.toContain('cover');
    expect(notices()).toEqual([
      ['warning', expect.stringContaining('more than the position') as string],
    ]);
  });

  // L'ancien suit à 90 000 : 15 % éloigne le stop, 5 % le rapproche.
  it('frames a replacement that loosens the stop, not one that tightens it', () => {
    orders = [trailing(1, '0.01')];
    open({ replacingOid: 1 });
    trail('0.01', '15');
    expect(notices()).toEqual([['warning', expect.stringContaining('looser') as string]]);

    trail('0.01', '5');
    expect(facts().join()).toContain('tighter');
    expect(notices()).toEqual([]);
  });

  it('says why nothing can be sent when the open orders cannot be read', () => {
    open({}, () => throwError(() => new Error('connection refused')));
    trail('0.01', '10');

    expect(sheet.canReview()).toBe(false);
    expect(notices()).toEqual([
      ['danger', expect.stringContaining('nothing can be sent') as string],
    ]);
  });
});
