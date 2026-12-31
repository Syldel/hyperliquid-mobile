import { CUSTOM_ELEMENTS_SCHEMA } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { ModalController } from '@ionic/angular/standalone';
import { MiniChartComponent } from '@shared/components/mini-chart/mini-chart.component';
import type { HLPerpPositionDetail } from '@syldel/hl-shared-types';
import { ClosePositionComponent } from '../../../open-orders/market-order/close-position.component';
import { OrderFormComponent } from '../../../open-orders/open-form/order-form.component';
import { TrailingStopFormComponent } from '../../../open-orders/trailing-stop-form/trailing-stop-form.component';
import { PositionItemComponent } from './position-item.component';

/**
 * Les actions d'une carte ouverte. Un bouton branché sur la mauvaise feuille, ou une fermeture préparée du
 * mauvais côté, coûterait de l'argent : c'est ce que ces tests tiennent. Le mini-graphique lit des bougies,
 * il n'a rien à faire ici.
 */
describe('PositionItemComponent — the actions of an open card', () => {
  let fixture: ComponentFixture<PositionItemComponent>;
  let opened: { component: unknown; componentProps: Record<string, unknown> }[];
  let role: string;
  let changed: number;

  const position = (coin: string, szi: string) =>
    ({
      coin,
      szi,
      leverage: { type: 'isolated', value: 10 },
      entryPx: '89.914',
      positionValue: '21.65',
      unrealizedPnl: '-0.07',
      returnOnEquity: '-0.032',
      liquidationPx: '97.51',
      marginUsed: '2.16',
      maxLeverage: 20,
      cumFunding: { allTime: '0', sinceOpen: '0', sinceChange: '0' },
    }) as HLPerpPositionDetail;

  function render(detail: HLPerpPositionDetail): void {
    opened = [];
    role = 'cancel';
    changed = 0;
    TestBed.configureTestingModule({
      providers: [
        {
          provide: ModalController,
          useValue: {
            create: (options: (typeof opened)[number]) => {
              opened.push(options);
              return Promise.resolve({
                present: () => Promise.resolve(),
                onDidDismiss: () => Promise.resolve({ data: undefined, role }),
              });
            },
          },
        },
      ],
    });
    TestBed.overrideComponent(PositionItemComponent, { remove: { imports: [MiniChartComponent] } });
    TestBed.overrideComponent(PositionItemComponent, {
      set: { schemas: [CUSTOM_ELEMENTS_SCHEMA] },
    });
    fixture = TestBed.createComponent(PositionItemComponent);
    fixture.componentRef.setInput('position', detail);
    fixture.componentRef.setInput('protection', { verdict: 'read', sl: [], tp: [], notes: [] });
    fixture.componentInstance.changed.subscribe(() => changed++);
    fixture.detectChanges();
  }

  const host = () => fixture.nativeElement as HTMLElement;
  const buttons = () => [...host().querySelectorAll<HTMLElement>('ion-button')];
  const tapRow = () => {
    host().querySelector<HTMLElement>('ion-item')!.click();
    fixture.detectChanges();
  };
  const press = async (label: string) => {
    buttons()
      .find((b) => b.textContent.trim() === label)!
      .click();
    await fixture.whenStable();
    fixture.detectChanges();
  };

  it('offers no action before the card is open, and folds back on a second tap', () => {
    render(position('ETH', '0.0125'));
    expect(buttons()).toHaveLength(0);

    tapRow();
    expect(buttons().map((b) => b.textContent.trim())).toEqual(['Market', 'Limit', 'Trail']);

    tapRow();
    expect(buttons()).toHaveLength(0);
  });

  it.each([
    ['Market', ClosePositionComponent],
    ['Limit', OrderFormComponent],
    ['Trail', TrailingStopFormComponent],
  ])('opens the right sheet for %s, and leaves the card open', async (label, component) => {
    render(position('ETH', '0.0125'));
    tapRow();
    await press(label);

    expect(opened.map((o) => o.component)).toEqual([component]);
    expect(buttons()).toHaveLength(3);
  });

  it.each([
    ['a long', 'ETH', '0.0125', { coin: 'ETH', isBuy: false, sz: '0.0125' }],
    ['a short', 'xyz:BRENTOIL', '-0.24', { coin: 'xyz:BRENTOIL', isBuy: true, sz: '0.24' }],
  ])('prepares a limit order that closes %s', async (_, coin, szi, preset) => {
    render(position(coin, szi));
    tapRow();
    await press('Limit');

    expect(opened[0].componentProps['closePreset']).toEqual(preset);
  });

  it.each(['Market', 'Limit', 'Trail'])(
    'reads the account again only after %s went through',
    async (label) => {
      render(position('ETH', '0.0125'));
      tapRow();
      await press(label);
      expect(changed).toBe(0);

      role = 'confirm';
      await press(label);
      expect(changed).toBe(1);
    },
  );
});
