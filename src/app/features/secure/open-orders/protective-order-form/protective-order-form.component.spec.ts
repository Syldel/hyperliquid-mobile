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
  function open(mainSz = '0.0056', context: Partial<ProtectiveOrderFormComponent> = {}): void {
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
      ...context,
    });
    fixture.detectChanges();
  }

  it('refuses a Stop Loss worth under 10 $ when it triggers, and adds nothing', () => {
    open();
    sheet.onPriceOffsetInput('10'); // 0,0056 × 1 777,7 ≈ 9,96 $.
    expect(sheet.minimumRefusal()).toContain('when it triggers, under the 10 $ minimum');
    expect(sheet.blocked()?.tone).toBe('danger');
    expect(sheet.isFormInvalid()).toBe(true);

    sheet.confirm();
    expect(dismiss).not.toHaveBeenCalled();
  });

  it('lets the same Stop Loss through when it is worth 10 $ or more at its trigger', () => {
    open();
    sheet.onPriceOffsetInput('2'); // 0,0056 × 1 935,7 ≈ 10,84 $.
    expect(sheet.minimumRefusal()).toBeNull();
    expect(sheet.blocked()).toBeNull();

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

    // La taille montrait 0,125 et la protection gardait 150 % : 0,1875 partait.
    it('never protects more than the order: a size over 100 % is brought back to it', () => {
      openOnBtc();
      sheet.onPriceOffsetInput('5');
      sheet.onSizePercentInput('150');

      expect(sheet.sz()).toBe('0.12500');
      expect(sheet.sizePercentText()).toBe('150'); // rien ne bouge pendant la frappe.
      sheet.settleSizePercent();
      expect(sheet.sizePercentText()).toBe('100');
      expect(kept().sizePercent).toBe(100);
    });

    it('keeps a typed size percentage whole, and shows it short once the field is left', () => {
      openOnBtc();
      sheet.onPriceOffsetInput('5');
      sheet.onSizePercentInput('33.333');
      sheet.settleSizePercent();

      expect(sheet.sizePercentText()).toBe('33.33');
      expect(kept().sizePercent).toBe(33.333);
    });

    // L'ancien prix restait affiché, et la protection partait au prix d'entrée.
    it('refuses an emptied offset, and shows no trigger price for it', () => {
      openOnBtc();
      sheet.onPriceOffsetInput('5');
      sheet.onPriceOffsetInput('');

      expect(sheet.triggerPx()).toBe('');
      sheet.confirm();
      expect(dismiss).not.toHaveBeenCalled();
    });

    it('refuses an emptied size percentage, and leaves both fields empty', () => {
      openOnBtc();
      sheet.onPriceOffsetInput('5');
      sheet.onSizePercentInput('');
      sheet.settleSizePercent();

      expect([sheet.sizePercentText(), sheet.sz()]).toEqual(['', '']);
      sheet.confirm();
      expect(dismiss).not.toHaveBeenCalled();
    });

    it('leaves a price on the wrong side as typed: the sheet refuses it, it does not replace it', () => {
      openOnBtc();
      sheet.onTriggerPriceInput('48000.4');
      sheet.settleTrigger();

      expect(sheet.triggerPx()).toBe('48000.4');
      expect(sheet.isFormInvalid()).toBe(true);
    });
  });

  /** Les SL et les TP se comptent à part ; la somme d'un type ne dépasse pas l'ordre (demandé le 2026-12-23). */
  describe('when other protections already take a share', () => {
    const openWith = (remaining: { tp: number; sl: number }) => open('1', { remaining });

    it('proposes what is left of the kind, stop loss or take profit', () => {
      openWith({ sl: 60, tp: 100 });
      expect([sheet.sizePercentText(), sheet.sz()]).toEqual(['60', '0.6000']);

      sheet.onKindChange('tp');
      expect([sheet.sizePercentText(), sheet.sz()]).toEqual(['100', '1.0000']);
    });

    it('takes no more than what is left, typed as a percentage', () => {
      openWith({ sl: 60, tp: 100 });
      sheet.onPriceOffsetInput('4');
      sheet.onSizePercentInput('80');
      expect(sheet.sz()).toBe('0.6000');

      sheet.confirm();
      expect(dismiss).toHaveBeenCalledWith(expect.objectContaining({ sizePercent: 60 }), 'confirm');
    });

    it('refuses more than what is left, typed as a size, and says so', () => {
      openWith({ sl: 60, tp: 100 });
      sheet.onPriceOffsetInput('4');
      sheet.onSizeInput('0.8');

      expect(sheet.sizeRefusal()).toBe('Exceeds what is left');
      sheet.confirm();
      expect(dismiss).not.toHaveBeenCalled();
    });

    // Après 0,10 sur 0,15, il reste 33,333333 % ; les 0,05 restants font 33,33333333 %, un cheveu de plus.
    it('takes the whole rest typed as a size, without going over by its rounding', () => {
      open('0.15', { szDecimals: 2, remaining: { sl: 33.333333, tp: 100 } });
      sheet.onSizeInput('0.05');

      expect(sheet.sizeRefusal()).toBeNull();
      expect(sheet.sizePercent()).toBe(33.333333);
    });

    it('keeps a typed share when the kind changes, within what is left for it', () => {
      openWith({ sl: 60, tp: 30 });
      sheet.onSizePercentInput('40');
      sheet.onKindChange('tp');
      expect(sheet.sizePercentText()).toBe('30');

      sheet.onKindChange('sl');
      expect(sheet.sizePercentText()).toBe('40');
    });

    it('opens on the take profits once the stops cover the whole order', () => {
      openWith({ sl: 0, tp: 60 });
      expect([sheet.kind(), sheet.sizePercentText()]).toEqual(['tp', '60']);
    });

    // Gris et non rouge : rien n'est faux, il n'y a plus rien à ajouter.
    it('says a kind is covered, and adds nothing more to it', () => {
      openWith({ sl: 0, tp: 60 });
      sheet.onKindChange('sl');
      sheet.onPriceOffsetInput('4');

      expect(sheet.blocked()).toEqual({
        tone: 'info',
        text: 'Stop losses already cover the whole order.',
      });
      sheet.confirm();
      expect(dismiss).not.toHaveBeenCalled();
    });
  });

  /**
   * La raison du blocage, au-dessus du bouton (`docs/conventions.md`, « Un contrôle indisponible dit
   * pourquoi »). La feuille s'ouvre sans déclencheur : le bouton y était terni et muet (jusqu'au 2026-12-31).
   */
  describe('why the protection is blocked', () => {
    const info = (text: string) => ({ tone: 'info', text });
    const danger = (text: string) => ({ tone: 'danger', text });

    it('asks for the trigger price as soon as it opens, and names the kind', () => {
      open();
      expect(sheet.blocked()).toEqual(info('To add this Stop Loss: enter a trigger price.'));
      sheet.onKindChange('tp');
      expect(sheet.blocked()).toEqual(info('To add this Take Profit: enter a trigger price.'));
    });

    it('asks for an emptied size', () => {
      open();
      sheet.onPriceOffsetInput('2');
      sheet.onSizeInput('');
      expect(sheet.blocked()).toEqual(info('To add this Stop Loss: enter a size.'));
    });

    it('says how much can still be protected', () => {
      open('1');
      sheet.onSizeInput('2');
      expect(sheet.blocked()).toEqual(danger('The size must be at most 1, the whole order.'));
    });

    it('says how much the other protections leave', () => {
      open('1', { remaining: { sl: 60, tp: 100 } });
      sheet.onSizeInput('0.8');
      expect(sheet.blocked()).toEqual(
        danger('The size must be at most 0.6, what is left to protect.'),
      );
    });

    // Le bon côté change avec le sens de l'ordre et avec le type de protection.
    it.each([
      { mainIsBuy: true, kind: 'sl', typed: '2000', side: 'below' },
      { mainIsBuy: true, kind: 'tp', typed: '1900', side: 'above' },
      { mainIsBuy: false, kind: 'sl', typed: '1900', side: 'above' },
      { mainIsBuy: false, kind: 'tp', typed: '2000', side: 'below' },
    ])('asks for a $kind $side the entry price (long: $mainIsBuy)', (c) => {
      open('1', { mainIsBuy: c.mainIsBuy });
      sheet.onKindChange(c.kind);
      sheet.onTriggerPriceInput(c.typed);
      const name = c.kind === 'tp' ? 'Take Profit' : 'Stop Loss';
      expect(sheet.blocked()).toEqual(
        danger(`This ${name} must trigger ${c.side} the entry price (1975.2).`),
      );
    });

    // Une garde : « Add » demande une taille, le formulaire d'ordre n'ouvre pas la feuille sans elle.
    it('sends back to the order when it has no size', () => {
      open('');
      expect(sheet.blocked()?.text).toContain('enter the size of the order first');
    });

    // « Add » s'affiche dès que le prix n'est pas vide : « 0 » ouvre donc la feuille.
    it('sends back to the order when its price is 0', () => {
      open('1', { mainLimitPx: '0' });
      expect(sheet.blocked()?.text).toContain('enter the price of the order first');
    });
  });

  it('counts only the protected share of the size', () => {
    open();
    sheet.onPriceOffsetInput('2');
    sheet.onSizePercentInput('50'); // 0,0028 × 1 935,7 ≈ 5,42 $.
    expect(sheet.minimumRefusal()).toContain('≈ 5.42 $');
  });
});

/** Le vrai gabarit : la raison s'affiche, dans le pied de la feuille, et le bouton en dépend. */
describe('ProtectiveOrderFormComponent — the reason on screen', () => {
  it('shows the reason above the button, and nothing once the protection can be added', () => {
    TestBed.configureTestingModule({
      providers: [{ provide: ModalController, useValue: { dismiss: vi.fn() } }],
    });
    const fixture = TestBed.createComponent(ProtectiveOrderFormComponent);
    const sheet = fixture.componentInstance;
    Object.assign(sheet, {
      coin: 'ETH',
      mainLimitPx: '1975.2',
      mainSz: '1',
      szDecimals: 4,
    });
    fixture.detectChanges();
    const footer = () => {
      fixture.detectChanges();
      return (fixture.nativeElement as HTMLElement).querySelector('ion-footer')!;
    };

    const notice = footer().querySelector('app-notice[data-tone="info"]');
    expect(notice?.textContent).toContain('enter a trigger price');
    expect(sheet.isFormInvalid()).toBe(true);

    sheet.onPriceOffsetInput('2');
    expect(footer().querySelector('app-notice')).toBeNull();
    expect(sheet.isFormInvalid()).toBe(false);
  });
});
