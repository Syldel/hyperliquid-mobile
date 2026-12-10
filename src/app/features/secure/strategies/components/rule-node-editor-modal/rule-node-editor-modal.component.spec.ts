import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { ModalController } from '@ionic/angular/standalone';
import { BotService } from '@services/bot.service';
import type { RuleNode } from '@syldel/trading-shared-types';
import { RuleNodeEditorModalComponent } from './rule-node-editor-modal.component';

/**
 * L'éditeur d'un nœud n'était pas testé : il ne fabrique rien, il recopie le nœud et y pose ce
 * qu'on choisit. Le nom d'un groupe (types partagés 0.53.0) est la première valeur qu'il
 * **transforme** — nettoyée, ou retirée quand le champ est vidé — et c'est ce chemin, du champ
 * jusqu'au nœud rendu, que ces tests tiennent.
 */
const close: RuleNode = {
  type: 'comparison',
  operator: 'GT',
  left: { type: 'price', field: 'close' },
  right: { type: 'number', value: 1 },
};

describe('RuleNodeEditorModalComponent', () => {
  let fixture: ComponentFixture<RuleNodeEditorModalComponent>;
  let component: RuleNodeEditorModalComponent;
  let modalCtrl: { dismissed: { data: unknown; role?: string }[] };

  function mount(node: RuleNode): void {
    fixture = TestBed.createComponent(RuleNodeEditorModalComponent);
    component = fixture.componentInstance;
    fixture.componentRef.setInput('initialNode', node);
    fixture.detectChanges();
  }

  /** Le nœud tel qu'il repartirait vers l'arbre de règles. */
  function confirmed(): unknown {
    component.confirm();
    return modalCtrl.dismissed.at(-1)?.data;
  }

  /** Une saisie dans le champ du nom, par l'événement que le gabarit écoute. */
  function type(text: string): void {
    const input = fixture.debugElement.query((el) => el.name === 'ion-input');
    input.triggerEventHandler('ionInput', { detail: { value: text } });
    fixture.detectChanges();
  }

  beforeEach(() => {
    TestBed.configureTestingModule({
      imports: [RuleNodeEditorModalComponent],
      providers: [{ provide: BotService, useValue: { ruleBuilderGrammar: signal(null) } }],
    });
    modalCtrl = TestBed.inject(ModalController) as unknown as typeof modalCtrl;
    modalCtrl.dismissed.length = 0;
  });

  it('names a group with the text typed in its field, trimmed', () => {
    mount({ type: 'logical', operator: 'OR', conditions: [close] });

    type(' Breakout ');

    expect(confirmed()).toEqual({
      type: 'logical',
      operator: 'OR',
      conditions: [close],
      label: 'Breakout',
    });
  });

  it('shows the current name and removes the field when it is cleared', () => {
    mount({ type: 'logical', operator: 'OR', conditions: [close], label: 'Breakout' });
    expect(component.labelDraft()).toBe('Breakout');

    type('');

    expect(confirmed()).toEqual({ type: 'logical', operator: 'OR', conditions: [close] });
  });

  it('keeps the name when only the operator changes', () => {
    mount({ type: 'logical', operator: 'OR', conditions: [close], label: 'Breakout' });

    component.patch({ operator: 'AND' });

    expect(confirmed()).toEqual({
      type: 'logical',
      operator: 'AND',
      conditions: [close],
      label: 'Breakout',
    });
  });

  it('gives a condition that is not a group neither a name field nor a name', () => {
    mount(close);

    expect(fixture.debugElement.query((el) => el.name === 'ion-input')).toBeNull();
    expect(confirmed()).toBe(close);
  });
});
