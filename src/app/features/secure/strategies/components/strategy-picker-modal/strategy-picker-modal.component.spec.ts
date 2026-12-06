import { TestBed } from '@angular/core/testing';
import type { StrategyDocument } from '../../models/strategy-document.model';
import { StrategyLibraryService } from '../../services/strategy-library.service';
import { StrategyPickerModalComponent } from './strategy-picker-modal.component';

const document: StrategyDocument = {
  id: 'st_1',
  name: 'Breakout',
  block: { exitBehavior: 'STRATEGY_SIGNAL' },
  createdAt: 1,
  updatedAt: 1,
  schemaVersion: 2,
};

describe('StrategyPickerModalComponent', () => {
  // Une copie de la marketplace prend le nom publié : choisir la mauvaise pour une paire, c'est
  // faire tourner le bot sur une autre stratégie que celle qu'on croit.
  it('tells a marketplace copy apart from its source, which shares its name', async () => {
    const copy: StrategyDocument = {
      ...document,
      id: 'st_copy',
      forkedFrom: { publishedId: 'pub_1', version: 2, name: 'Breakout', author: 'rabby_01' },
    };
    TestBed.configureTestingModule({
      providers: [
        { provide: StrategyLibraryService, useValue: { load: async () => [document, copy] } },
      ],
    });
    const fixture = TestBed.createComponent(StrategyPickerModalComponent);
    await fixture.whenStable();
    fixture.detectChanges();

    const origins = [...(fixture.nativeElement as HTMLElement).querySelectorAll('ion-item')].map(
      (item) => item.querySelector('.origin')?.textContent?.trim() ?? null,
    );
    expect(origins).toEqual([null, 'From “Breakout” v2 by rabby_01']);
  });
});
