import { ComponentFixture, TestBed } from '@angular/core/testing';
import { BotService } from '@services/bot.service';
import type { IndicatorMetadata } from '@syldel/trading-shared-types';
import { of } from 'rxjs';
import { IndicatorPickerComponent } from './indicator-picker.component';
import type { ActiveIndicator } from './models/indicator.model';
import { IndicatorColorService } from './services/indicator-color.service';

// Recopiés de la réponse réelle de `GET /exchanges/meta` (mesurée le 2026-11-22).
const HMA: IndicatorMetadata = {
  name: 'hma',
  label: 'Hull Moving Average',
  overlay: true,
  parameters: [{ type: 'number', name: 'period', label: 'Period', defaultValue: 9 }],
} as IndicatorMetadata;
const EMA: IndicatorMetadata = {
  name: 'ema',
  label: 'Exponential Moving Average',
  overlay: true,
  parameters: [{ type: 'number', name: 'period', label: 'Period', defaultValue: 9 }],
} as IndicatorMetadata;

const EXISTING_HMA: ActiveIndicator = {
  id: 'hma-ab12',
  request: { name: 'hma', period: 21 } as ActiveIndicator['request'],
  visible: true,
  color: '#2962ff',
};

describe('IndicatorPickerComponent', () => {
  let fixture: ComponentFixture<IndicatorPickerComponent>;

  /**
   * Monte la modale comme Ionic le fait réellement : `provideIonicAngular()` sans
   * `useSetInputAPI` applique les `componentProps` par `Object.assign` — le signal
   * d'entrée est REMPLACÉ par la fonction fournie, il ne reçoit pas de valeur.
   * `setInput` ne reproduirait pas le défaut : c'est `() => undefined`, passé par
   * watchlist-detail à l'ajout, qui faisait croire à une édition.
   */
  function open(editing: ActiveIndicator | undefined): HTMLElement {
    fixture = TestBed.createComponent(IndicatorPickerComponent);
    Object.assign(fixture.componentInstance, { editingIndicator: () => editing });
    fixture.detectChanges();
    return fixture.nativeElement as HTMLElement;
  }

  const text = (root: HTMLElement, selector: string) =>
    root.querySelector(selector)?.textContent?.trim();
  const listed = (root: HTMLElement) =>
    [...root.querySelectorAll('ion-item h3')].map((h) => h.textContent?.trim());
  const backButton = (root: HTMLElement) =>
    root.querySelector<HTMLElement>('ion-toolbar ion-button[slot="start"]');

  beforeEach(() => {
    TestBed.configureTestingModule({
      imports: [IndicatorPickerComponent],
      providers: [
        // Le sélecteur ne lit que `indicators` dans la réponse de /exchanges/meta.
        {
          provide: BotService,
          useValue: { getExchangeFormMetadata: () => of({ indicators: [EMA, HMA] }) },
        },
        {
          provide: IndicatorColorService,
          useValue: {
            peek: async () => undefined,
            randomColor: () => '#123456',
            set: async () => undefined,
          },
        },
      ],
    });
  });

  describe('opened to add an indicator, as watchlist-detail does', () => {
    it('offers the add flow, not the edit one, once an indicator is picked', () => {
      const root = open(undefined);
      fixture.componentInstance.pick(HMA);
      fixture.detectChanges();

      expect(fixture.componentInstance.isEditMode()).toBe(false);
      expect(text(root, 'ion-title')).toBe('Hull Moving Average');
      expect(text(root, 'ion-button[expand="block"]')).toBe('Add');
    });

    it('lets the user go back from the form to the list', () => {
      const root = open(undefined);
      fixture.componentInstance.pick(HMA);
      fixture.detectChanges();

      const back = backButton(root);
      expect(back).not.toBeNull();
      back!.click();
      fixture.detectChanges();
      expect(listed(root)).toEqual(['Exponential Moving Average', 'Hull Moving Average']);
    });

    it('keeps the search when coming back from the form', () => {
      const root = open(undefined);
      fixture.componentInstance.searchQuery.set('hull');
      fixture.detectChanges();
      expect(listed(root)).toEqual(['Hull Moving Average']);

      fixture.componentInstance.pick(HMA);
      fixture.detectChanges();
      const back = backButton(root);
      expect(back).not.toBeNull();
      back!.click();
      fixture.detectChanges();

      expect(listed(root)).toEqual(['Hull Moving Average']);
    });
  });

  describe('opened to edit an existing indicator', () => {
    it('opens straight on its form, titled and saved as an edit, with no way back to the list', () => {
      const root = open(EXISTING_HMA);

      expect(fixture.componentInstance.isEditMode()).toBe(true);
      expect(text(root, 'ion-title')).toBe('Edit Hull Moving Average');
      expect(text(root, 'ion-button[expand="block"]')).toBe('Save');
      expect(backButton(root)).toBeNull();
    });
  });
});
