import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { IonIcon } from '@ionic/angular/standalone';
import { alertCircleOutline, informationCircleOutline, warningOutline } from 'ionicons/icons';
import { NoticeComponent, type NoticeTone } from './notice.component';

@Component({
  imports: [NoticeComponent],
  template: `
    <app-notice [tone]="tone()" [busy]="busy()">
      Enter a size.
      <button>Retry</button>
    </app-notice>
  `,
})
class HostComponent {
  readonly tone = signal<NoticeTone>('info');
  readonly busy = signal(false);
}

describe('NoticeComponent', () => {
  function mount(tone: NoticeTone, busy = false) {
    const fixture = TestBed.createComponent(HostComponent);
    fixture.componentInstance.tone.set(tone);
    fixture.componentInstance.busy.set(busy);
    fixture.detectChanges();
    const el = (fixture.nativeElement as HTMLElement).querySelector('app-notice');
    const icon = fixture.debugElement.query(By.directive(IonIcon));
    return { el, icon: icon ? (icon.componentInstance as { icon?: string }).icon : null };
  }

  it('shows the message and the action given to it', () => {
    const { el } = mount('danger');
    expect(el?.textContent).toContain('Enter a size.');
    expect(el?.querySelector('button')).not.toBeNull();
  });

  // Une couleur seule ne suffit pas (WCAG 1.4.1) : chaque ton a son icône, et aucune n'est partagée.
  it.each<[NoticeTone, string]>([
    ['info', informationCircleOutline],
    ['warning', warningOutline],
    ['danger', alertCircleOutline],
  ])('gives the tone %s its own icon, never the colour alone', (tone, expected) => {
    const { el, icon } = mount(tone);
    expect(el?.getAttribute('data-tone')).toBe(tone);
    expect(icon).toBe(expected);
  });

  it.each<[NoticeTone, string]>([
    ['info', 'status'],
    ['warning', 'alert'],
    ['danger', 'alert'],
  ])('announces the tone %s as %s: only a risk or an error interrupts', (tone, role) => {
    expect(mount(tone).el?.getAttribute('role')).toBe(role);
  });

  it('shows a spinner instead of the icon while something is awaited', () => {
    const { el, icon } = mount('info', true);
    expect(icon).toBeNull();
    expect(el?.querySelector('ion-spinner')).not.toBeNull();
  });
});
