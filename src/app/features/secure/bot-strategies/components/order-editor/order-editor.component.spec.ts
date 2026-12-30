import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ModalController } from '@ionic/angular/standalone';
import { BotService } from '@services/bot.service';
import type { PriceAnchor, StrategySideKey } from '@syldel/trading-shared-types';
import { latentEntryGroup, type LatentEntryGroup } from './latent-list.form';
import { OrderEditorComponent } from './order-editor.component';
import { protectiveEntryGroup, type ProtectiveEntryGroup } from './protection-list.form';

/** La fiche d'un ordre : une seule pour un latent et une protection, chacun avec ce qui le concerne. */
describe('OrderEditorComponent', () => {
  let answer: { data?: PriceAnchor; role: string };
  let created: { componentProps: { context: () => string } }[];

  beforeEach(() => {
    answer = { role: 'cancel' };
    created = [];
    TestBed.configureTestingModule({
      providers: [
        {
          provide: BotService,
          useValue: { ruleBuilderGrammar: signal(null), distanceUnits: () => [] },
        },
        {
          provide: ModalController,
          useValue: {
            create: async (options: (typeof created)[number]) => {
              created.push(options);
              return { present: async () => {}, onDidDismiss: async () => answer };
            },
          },
        },
      ],
    });
  });

  function mount(order: LatentEntryGroup | ProtectiveEntryGroup, side: StrategySideKey = 'long') {
    const fixture = TestBed.createComponent(OrderEditorComponent);
    fixture.componentRef.setInput('order', order);
    fixture.componentRef.setInput('side', side);
    fixture.detectChanges();
    const host = fixture.nativeElement as HTMLElement;
    const text = (selector: string) =>
      [...host.querySelectorAll(selector)].map((e) =>
        (e.textContent ?? '').replace(/\s+/g, ' ').trim(),
      );
    return { fixture, host, text };
  }

  it('asks a latent entry nothing that only makes sense for a protection', () => {
    expect(mount(latentEntryGroup({ sizePercent: 50 })).text('.field-label')).toEqual([
      'Anchor',
      'Distance from the anchor',
      'Size',
    ]);
    expect(mount(protectiveEntryGroup({ tpsl: 'sl' })).text('.field-label')).toEqual([
      'Anchor',
      'Distance from the anchor',
      'Position size',
      'Once placed, it may',
    ]);
  });

  // Le sens est celui du bot : se tromper de côté ferait relire un stop comme un objectif.
  it.each([
    ['long', 'tp', '↑ above'],
    ['long', 'sl', '↓ below'],
    ['short', 'tp', '↓ below'],
    ['short', 'sl', '↑ above'],
  ] as const)('says on which side of its anchor a %s %s sits', (side, tpsl, expected) => {
    expect(mount(protectiveEntryGroup({ tpsl }), side).text('.hint--price')[0]).toContain(expected);
  });

  it('puts a buy below its anchor and a sell above', () => {
    const latent = () => latentEntryGroup({ sizePercent: 50 });

    expect(mount(latent(), 'long').text('.hint--price')[0]).toContain('− 1×ATR · ↓ below');
    expect(mount(latent(), 'short').text('.hint--price')[0]).toContain('+ 1×ATR · ↑ above');
  });

  // Une condition gardée sans être montrée ferait prendre un ordre conditionnel pour un ordre posé.
  it('shows the condition it keeps', () => {
    const order = protectiveEntryGroup({
      tpsl: 'sl',
      condition: {
        type: 'comparison',
        left: { type: 'price', field: 'close' },
        operator: 'GT',
        right: { type: 'number', value: 100 },
      },
    });

    expect(mount(order).text('.condition')).toEqual(['close > 100']);
  });

  it('says that an order that is not a limit order is refused', () => {
    const order = latentEntryGroup({
      sizePercent: 50,
      orderType: 'market' as unknown as 'limit',
    });

    expect(mount(order).text('.hint--error')[0]).toContain('Stored as a market order');
  });

  // Vider un champ pour y taper une autre valeur n'est pas une faute.
  it('says what a field refuses once it was left, not while it is typed', () => {
    const order = latentEntryGroup({ sizePercent: 50 });
    order.controls.distanceValue.setValue('');
    const { fixture, text } = mount(order);
    expect(text('.hint--error')).toEqual([]);

    order.controls.distanceValue.markAsTouched();
    fixture.detectChanges();

    expect(text('.hint--error')).toEqual(['Distance: between 0.1 and 20']);
  });

  it('writes the anchor chosen in its editor, tells it, and shows it', async () => {
    const order = protectiveEntryGroup({ tpsl: 'sl' });
    const { fixture, text } = mount(order);
    const changed = vi.fn();
    fixture.componentInstance.changed.subscribe(changed);
    answer = { data: { source: 'MARKET' }, role: 'confirm' };

    await fixture.componentInstance.openAnchorEditor();
    await fixture.whenStable();

    expect(created[0].componentProps.context()).toBe('protective');
    expect(order.controls.anchor.value).toEqual({ source: 'MARKET' });
    expect(changed).toHaveBeenCalledOnce();
    expect(text('.hint--price')[0]).toContain('Market price');
  });

  it('changes nothing when the anchor editor is cancelled', async () => {
    const order = latentEntryGroup({ sizePercent: 50, anchor: { source: 'MARKET' } });
    const { fixture } = mount(order);
    const changed = vi.fn();
    fixture.componentInstance.changed.subscribe(changed);
    answer = { data: { source: 'ENTRY' }, role: 'cancel' };

    await fixture.componentInstance.openAnchorEditor();

    expect(created[0].componentProps.context()).toBe('latent');
    expect(order.controls.anchor.value).toEqual({ source: 'MARKET' });
    expect(changed).not.toHaveBeenCalled();
  });
});
