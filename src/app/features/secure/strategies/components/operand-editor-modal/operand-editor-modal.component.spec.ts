import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { ModalController } from '@ionic/angular/standalone';
import { BotService } from '@services/bot.service';
import type { IndicatorMetadata, Operand } from '@syldel/trading-shared-types';
import { OperandEditorModalComponent } from './operand-editor-modal.component';

/**
 * Le formulaire d'opérande est testé pour le seul endroit où il *fabrique* une
 * valeur destinée au bot : le type de ce qu'il écrit dans un opérande
 * `indicator`.
 *
 * Un `ion-input`, même `type="number"`, rend une **chaîne**. Écrite telle
 * quelle, elle traversait tout : la validation partagée ne regardait que `name`
 * et `subField`, et `POST /exchanges/strategies/validate` répondait
 * `valid: true` (mesuré). Le bot calculait alors `2 / (period + 1)` avec
 * `period = "20"`, donc `2 / "201"` — un lissage dix fois trop long, sur une
 * stratégie que rien n'accusait. C'est l'incident que ces tests empêchent de
 * revenir.
 */
const emaMeta: IndicatorMetadata = {
  name: 'ema',
  label: 'Exponential Moving Average',
  overlay: true,
  parameters: [
    { type: 'number', name: 'period', label: 'Period', defaultValue: 9, min: 1, integer: true },
  ],
};

/** Les deux paramètres de `bbp`, comme le bot les sert : une période bornée, un multiplicateur libre. */
const bbpMeta: IndicatorMetadata = {
  name: 'bbp',
  label: 'Bollinger %B',
  overlay: false,
  parameters: [
    { type: 'number', name: 'period', label: 'Period', defaultValue: 20, min: 2, integer: true },
    { type: 'number', name: 'stdDev', label: 'StdDev', defaultValue: 2 },
  ],
};

const ichimokuMeta: IndicatorMetadata = {
  name: 'ichimoku',
  label: 'Ichimoku',
  overlay: true,
  parameters: [
    { type: 'number', name: 'spanPeriod', label: 'Span', defaultValue: 52 },
    {
      type: 'select',
      name: 'pivotType',
      label: 'Pivot',
      defaultValue: 'standard',
      options: [
        { label: 'Standard', value: 'standard' },
        { label: 'Fibonacci', value: 'fibonacci' },
      ],
    },
  ],
};

describe('OperandEditorModalComponent indicator parameters', () => {
  let fixture: ComponentFixture<OperandEditorModalComponent>;
  let component: OperandEditorModalComponent;
  let modalCtrl: { dismissed: { data: unknown; role?: string }[] };

  function mount(operand: Operand): void {
    fixture = TestBed.createComponent(OperandEditorModalComponent);
    component = fixture.componentInstance;
    fixture.componentRef.setInput('initialOperand', operand);
    fixture.detectChanges();
  }

  /** L'opérande tel qu'il partirait vers l'arbre de règles. */
  function confirmed(): Record<string, unknown> {
    component.confirm();
    return modalCtrl.dismissed.at(-1)?.data as Record<string, unknown>;
  }

  beforeEach(() => {
    TestBed.configureTestingModule({
      imports: [OperandEditorModalComponent],
      providers: [
        {
          provide: BotService,
          useValue: {
            indicators: signal([emaMeta, bbpMeta, ichimokuMeta]),
            transforms: signal([]),
            functions: signal([]),
            ruleBuilderGrammar: signal(null),
          },
        },
      ],
    });

    modalCtrl = TestBed.inject(ModalController) as unknown as typeof modalCtrl;
    modalCtrl.dismissed.length = 0;
  });

  // La régression elle-même : c'est ce que rend `ion-input`.
  it('writes a number when the field hands back a numeric string', () => {
    mount({ type: 'indicator', name: 'ema', period: 9 } as unknown as Operand);

    component.onParameterChange('period', '20');

    expect(confirmed()['period']).toBe(20);
  });

  // Un paramètre jamais touché garde le défaut du catalogue, déjà numérique.
  it('keeps the catalogue default untouched when the field is never edited', () => {
    mount({ type: 'indicator', name: 'ema', period: 9 } as unknown as Operand);

    expect(confirmed()['period']).toBe(9);
  });

  // Rouvrir un document déjà atteint suffit à le réparer : la valeur relue est
  // ramenée au type que le catalogue déclare, sans attendre une saisie.
  it('repairs a parameter stored as a string by a previous build', () => {
    mount({ type: 'indicator', name: 'ema', period: '20' } as unknown as Operand);

    expect(confirmed()['period']).toBe(20);
  });

  /**
   * `JSON.stringify({ period: NaN })` donne `{"period":null}` : une saisie
   * illisible écrirait une valeur *absente* plutôt qu'une valeur fausse, et le
   * bot retomberait sur son propre défaut. On ne l'écrit pas du tout.
   */
  it('refuses a value that is not a finite number, rather than storing NaN', () => {
    mount({ type: 'indicator', name: 'ema', period: 9 } as unknown as Operand);

    component.onParameterChange('period', 'abc');

    expect(confirmed()['period']).toBe(9);
  });

  // Un champ vidé en cours de frappe n'efface pas la valeur précédente.
  it('ignores an empty field instead of clearing the parameter', () => {
    mount({ type: 'indicator', name: 'ema', period: 9 } as unknown as Operand);

    component.onParameterChange('period', '');

    expect(confirmed()['period']).toBe(9);
  });

  // Le type d'un `select` est celui que le catalogue déclare, pas celui que
  // l'événement transporte.
  it('keeps a select parameter as the catalogue declares it', () => {
    mount({
      type: 'indicator',
      name: 'ichimoku',
      spanPeriod: 52,
      pivotType: 'standard',
    } as unknown as Operand);

    component.onParameterChange('pivotType', 'fibonacci');

    expect(confirmed()['pivotType']).toBe('fibonacci');
  });

  /**
   * Un paramètre que ce build ne connaît pas vient d'un bot plus récent : il
   * traverse tel quel, comme tout ce que l'éditeur ne sait pas interpréter.
   */
  it('passes through a parameter the catalogue does not declare', () => {
    mount({
      type: 'indicator',
      name: 'ema',
      period: 9,
      smoothing: 'wilder',
    } as unknown as Operand);

    expect(confirmed()['smoothing']).toBe('wilder');
  });

  /**
   * Le bot refuse une période impossible depuis les types partagés 0.60.0, et la paire avec elle. Le
   * formulaire le dit là où elle se tape. La valeur reste affichée comme elle a été tapée : garder la
   * précédente en silence ferait partir une EMA(2) sous un champ qui montre 2.5.
   */
  describe('a period no candle count can be', () => {
    const element = () => fixture.nativeElement as HTMLElement;
    // Le bouton est un double : `disabled` y est une propriété, pas un attribut du DOM.
    const doneIsHeldBack = () =>
      fixture.debugElement
        .queryAll(By.css('ion-button'))
        .find((b) => (b.nativeElement as HTMLElement).textContent?.trim() === 'Done')!
        .componentInstance.disabled as boolean;
    const notes = () =>
      [...element().querySelectorAll('ion-note')].map((note) => note.textContent?.trim());

    function type(name: string, value: string): void {
      component.onParameterChange(name, value);
      fixture.detectChanges();
    }

    it.each(['0', '-5', '2.5'])('says so under the field and holds Done back at %s', (typed) => {
      mount({ type: 'indicator', name: 'ema', period: 9 } as unknown as Operand);

      type('period', typed);

      expect(component.parameterValue('period')).toBe(Number(typed));
      expect(notes()).toContain('Whole number, at least 1');
      expect(component.canConfirm()).toBe(false);
      expect(doneIsHeldBack()).toBe(true);
    });

    it('lets go as soon as the period is possible again', () => {
      mount({ type: 'indicator', name: 'ema', period: 9 } as unknown as Operand);

      type('period', '0');
      type('period', '21');

      expect(notes()).not.toContain('Whole number, at least 1');
      expect(doneIsHeldBack()).toBe(false);
      expect(confirmed()['period']).toBe(21);
    });

    // Ouvrir une condition écrite avant la règle la montre fausse, sans attendre une saisie.
    it('shows it on an operand already stored that way', () => {
      mount({ type: 'indicator', name: 'ema', period: 0 } as unknown as Operand);

      expect(notes()).toContain('Whole number, at least 1');
      expect(component.canConfirm()).toBe(false);
    });

    // La borne est celle du paramètre et de l'indicateur, jamais une règle écrite ici.
    it('reads the bounds the bot serves, parameter by parameter', () => {
      mount({ type: 'indicator', name: 'bbp', period: 20, stdDev: 2 } as unknown as Operand);

      type('stdDev', '2.5');
      expect(component.canConfirm()).toBe(true);

      type('period', '1');
      expect(notes()).toContain('Whole number, at least 2');
      expect(component.canConfirm()).toBe(false);
    });

    it('judges each parameter on its own value', () => {
      mount({ type: 'indicator', name: 'bbp', period: 20, stdDev: 'wide' } as unknown as Operand);

      expect(notes()).toContain('Number');
      expect(component.canConfirm()).toBe(false);
    });

    // Changer d'indicateur repart des défauts servis : l'erreur du précédent ne reste pas.
    it('forgets it with the indicator it belonged to', () => {
      mount({ type: 'indicator', name: 'ema', period: 0 } as unknown as Operand);

      component.onIndicatorChange('bbp');

      expect(component.canConfirm()).toBe(true);
    });
  });
});
