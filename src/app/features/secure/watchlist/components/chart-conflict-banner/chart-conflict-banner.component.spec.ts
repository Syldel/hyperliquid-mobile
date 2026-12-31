import { TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import type { ChartSide } from '../../utils/chart-merge.util';
import { ChartConflictBannerComponent } from './chart-conflict-banner.component';

/** Le bandeau d'un conflit : chaque conflit nommé, un seul choix, aucun côté suggéré. */
describe('ChartConflictBannerComponent', () => {
  const create = (inputs: { conflicts: string[]; busy?: boolean }) => {
    const fixture = TestBed.createComponent(ChartConflictBannerComponent);
    for (const [name, value] of Object.entries(inputs)) fixture.componentRef.setInput(name, value);
    fixture.detectChanges();
    const host = fixture.nativeElement as HTMLElement;
    const kept: ChartSide[] = [];
    fixture.componentInstance.keep.subscribe((side) => kept.push(side));
    const disabled = () =>
      fixture.debugElement
        .queryAll(By.css('ion-button'))
        .map((button) => (button.componentInstance as { disabled: boolean }).disabled);
    return { host, kept, disabled, buttons: [...host.querySelectorAll<HTMLElement>('ion-button')] };
  };

  it('names every conflict, and says what the chart shows until the choice is made', () => {
    const { host } = create({
      conflicts: [
        'Interval: 4H here, 1D on the account',
        'EMA 21: shown here, hidden on the account',
      ],
    });

    expect([...host.querySelectorAll('li')].map((line) => line.textContent?.trim())).toEqual([
      'Interval: 4H here, 1D on the account',
      'EMA 21: shown here, hidden on the account',
    ]);
    expect(host.querySelector('.conflict__note')?.textContent).toMatch(
      /shows this device’s values and is not sent/,
    );
  });

  // Le chart reste utilisable, il n'est seulement pas envoyé : un risque, pas une faute.
  it('warns without calling the conflict an error', () => {
    const { host } = create({ conflicts: ['Interval: 4H here, 1D on the account'] });

    expect(host.querySelector('app-notice')?.getAttribute('data-tone')).toBe('warning');
  });

  it('offers one choice for the whole chart, and tells which side was kept', () => {
    const { buttons, kept } = create({ conflicts: ['Interval: 4H here, 1D on the account'] });

    expect(buttons.map((button) => button.textContent?.trim())).toEqual([
      'Keep this device',
      'Keep the account',
    ]);

    for (const button of buttons) button.click();
    expect(kept).toEqual(['device', 'account']);
  });

  // Un second appui, sur l'autre côté, contredirait un choix déjà en train de s'écrire.
  it('takes no other choice while one is being written', () => {
    const conflicts = ['Interval: 4H here, 1D on the account'];

    expect(create({ conflicts }).disabled()).toEqual([false, false]);
    expect(create({ conflicts, busy: true }).disabled()).toEqual([true, true]);
  });
});
