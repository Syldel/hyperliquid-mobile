import { TestBed } from '@angular/core/testing';
import { SyncStatusBarComponent } from './sync-status-bar.component';

/** La ligne d'état partagée : une phrase, au plus un geste, et le journal quand on le demande. */
describe('SyncStatusBarComponent', () => {
  const create = (inputs: Record<string, unknown>) => {
    const fixture = TestBed.createComponent(SyncStatusBarComponent);
    for (const [name, value] of Object.entries(inputs)) fixture.componentRef.setInput(name, value);
    fixture.detectChanges();
    return fixture;
  };
  const buttons = (fixture: ReturnType<typeof create>) =>
    [...(fixture.nativeElement as HTMLElement).querySelectorAll('ion-button')].map(
      (button) => button.getAttribute('aria-label') ?? button.textContent?.trim(),
    );

  it('says its sentence as a status, its tone on the host', () => {
    const fixture = create({ text: 'BTC could not be sent', tone: 'warning' });
    const host = fixture.nativeElement as HTMLElement;

    expect(host.querySelector('[role="status"]')?.textContent?.trim()).toBe(
      'BTC could not be sent',
    );
    expect(host.getAttribute('data-tone')).toBe('warning');
  });

  it('offers a gesture only when it has a label, and the log unless told not to', () => {
    expect(buttons(create({ text: 'Synced' }))).toEqual(['Show what syncing with the account did']);
    expect(buttons(create({ text: 'Failed', actionLabel: 'Retry', showLog: false }))).toEqual([
      'Retry',
    ]);
  });

  it('tells which button was pressed', () => {
    const fixture = create({ text: 'Failed', actionLabel: 'Retry' });
    const acts: string[] = [];
    fixture.componentInstance.act.subscribe(() => acts.push('act'));
    fixture.componentInstance.openLog.subscribe(() => acts.push('log'));

    for (const button of (fixture.nativeElement as HTMLElement).querySelectorAll('ion-button')) {
      (button as HTMLElement).click();
    }

    expect(acts).toEqual(['act', 'log']);
  });
});
