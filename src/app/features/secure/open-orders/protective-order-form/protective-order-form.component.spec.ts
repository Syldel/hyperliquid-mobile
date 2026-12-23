import { ComponentFixture, TestBed } from '@angular/core/testing';
import { ModalController } from '@ionic/angular/standalone';
import { roundSize } from '@utils/hl-rounding.utils';
import { computeProtectiveTriggerPx } from '@utils/protective-order.utils';
import {
  ProtectiveOrderFormComponent,
  type ProtectiveOrderResult,
} from './protective-order-form.component';

/**
 * ============================================================================
 * Une protection qui vaudrait moins de 10 $ à son déclenchement ne s'ajoute pas : Hyperliquid
 * l'accepterait à la pose et la refuserait au déclenchement, sans rien fermer (mesuré le
 * 2026-11-13). La règle est testée à part (`order-minimum.utils.spec.ts`) ; ici, son branchement.
 * ============================================================================
 */
describe('ProtectiveOrderFormComponent — the 10 $ minimum at the trigger', () => {
  let fixture: ComponentFixture<ProtectiveOrderFormComponent>;
  let sheet: ProtectiveOrderFormComponent;
  let dismiss: ReturnType<typeof vi.fn>;

  /** Un long ETH de 0,0056 entré à 1 975,2 (≈ 11,06 $), comme la position mesurée. */
  function open(mainSz = '0.0056'): void {
    dismiss = vi.fn(() => Promise.resolve(true));
    TestBed.configureTestingModule({
      providers: [{ provide: ModalController, useValue: { dismiss } }],
    });
    TestBed.overrideComponent(ProtectiveOrderFormComponent, {
      set: { imports: [], template: '', templateUrl: undefined, styleUrls: [] },
    });
    fixture = TestBed.createComponent(ProtectiveOrderFormComponent);
    sheet = fixture.componentInstance;
    Object.assign(sheet, {
      coin: 'ETH',
      mainIsBuy: true,
      mainLimitPx: '1975.2',
      mainSz,
      szDecimals: 4,
      isSpotAsset: false,
    });
    fixture.detectChanges();
  }

  it('refuses a Stop Loss worth under 10 $ when it triggers, and adds nothing', () => {
    open();
    sheet.onPriceOffsetInput('10'); // 0,0056 × 1 777,7 ≈ 9,96 $.
    expect(sheet.minimumRefusal()).toContain('when it triggers, under the 10 $ minimum');
    expect(sheet.isFormInvalid()).toBe(true);

    sheet.confirm();
    expect(dismiss).not.toHaveBeenCalled();
  });

  it('lets the same Stop Loss through when it is worth 10 $ or more at its trigger', () => {
    open();
    sheet.onPriceOffsetInput('2'); // 0,0056 × 1 935,7 ≈ 10,84 $.
    expect(sheet.minimumRefusal()).toBeNull();

    sheet.confirm();
    expect(dismiss).toHaveBeenCalledWith(expect.objectContaining({ kind: 'sl' }), 'confirm');
  });

  /**
   * Une protection garde des POURCENTAGES de l'ordre principal, jamais le prix ni la taille saisis : quand on change
   * ensuite l'ordre, elle le suit. C'est voulu (confirmé le 2026-12-23) ; le prix saisi ne sert qu'à les obtenir.
   */
  describe('what it keeps of a typed price and size', () => {
    const kept = () => {
      sheet.confirm();
      return dismiss.mock.calls[0][0] as ProtectiveOrderResult;
    };
    const triggerFor = (limitPx: string, p: ProtectiveOrderResult) =>
      computeProtectiveTriggerPx({ isBuy: true, limitPx, szDecimals: 5, isSpot: false }, p);

    function openOnBtc(): void {
      open('0.125');
      Object.assign(sheet, { coin: 'BTC', mainLimitPx: '47162', szDecimals: 5 });
    }

    // Coupé à deux décimales, 4,58 % rendait 45002.
    it('gives back the very price that was typed', () => {
      openOnBtc();
      sheet.onTriggerPriceInput('45000');

      expect(sheet.priceOffsetPercent()).toBe('4.58');
      expect(triggerFor('47162', kept())).toBe('45000');
    });

    it('keeps no price: the protection follows the main order when its price changes', () => {
      openOnBtc();
      sheet.onTriggerPriceInput('45000');
      const protection = kept();

      expect(Object.values(protection)).not.toContain('45000');
      // 45000 / 47162 = 0,954158… : la même part de 50000 vaut 47707,9.
      expect(triggerFor('50000', protection)).toBe('47708');
    });

    it('takes a typed percentage as it is', () => {
      openOnBtc();
      sheet.onPriceOffsetInput('5');

      expect(sheet.triggerPx()).toBe('44804'); // 47162 × 0,95 = 44803,9
      expect(kept().priceOffsetPercent).toBe(5);
    });

    // Arrondie au pourcent, 0,03 sur 0,125 (24 %) tombait juste, mais 0,0301 (24,08 %) partait à 0,03.
    it('gives back the very size that was typed, shown as a short percentage', () => {
      openOnBtc();
      sheet.onPriceOffsetInput('5');
      sheet.onSizeInput('0.0301');

      expect(sheet.sizePercentText()).toBe('24.08');
      expect(roundSize((0.125 * kept().sizePercent) / 100, 5)).toBe('0.03010');
    });

    it('shows, once a field is left, what will be sent', () => {
      openOnBtc();
      sheet.onTriggerPriceInput('45000.4');
      sheet.settleTrigger();
      sheet.onSizeInput('0.0301049');
      sheet.settleSize();

      expect(sheet.triggerPx()).toBe('45000');
      expect(sheet.sz()).toBe('0.03010');
    });

    it('leaves a price on the wrong side as typed: the sheet refuses it, it does not replace it', () => {
      openOnBtc();
      sheet.onTriggerPriceInput('48000.4');
      sheet.settleTrigger();

      expect(sheet.triggerPx()).toBe('48000.4');
      expect(sheet.isFormInvalid()).toBe(true);
    });
  });

  it('counts only the protected share of the size', () => {
    open();
    sheet.onPriceOffsetInput('2');
    sheet.onSizePercentInput('50'); // 0,0028 × 1 935,7 ≈ 5,42 $.
    expect(sheet.minimumRefusal()).toContain('≈ 5.42 $');
  });
});
