import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { ModalController } from '@ionic/angular/standalone';
// Le type des doubles seulement : la classe que sert l'alias de `vitest.config.ts` n'est pas celle
// qu'un import direct embarquerait, d'où une recherche par sélecteur plutôt que par directive.
import type { IonRadioGroupStub, IonRadioStub } from '@shared/testing/ionic-stubs';
import {
  WATCHLIST_ITEM_SCHEMA_VERSION,
  type WatchlistItem,
} from '../../models/watchlist-item.model';
import type { ChartJoinPlan } from '../../utils/chart-sync.util';
import { ChartJoinModalComponent } from './chart-join-modal.component';

/**
 * La jonction qui demande un choix : un choix par paire qui diffère, le compte par défaut
 * (`docs/watchlist/account-sync.md`, « La première jonction »).
 */
describe('ChartJoinModalComponent', () => {
  const chart = (coin: string, interval: WatchlistItem['interval']): WatchlistItem => ({
    coin,
    interval,
    addedAt: 1,
    updatedAt: 1,
    schemaVersion: WATCHLIST_ITEM_SCHEMA_VERSION,
    layout: { activeIndicators: [], strategyRefs: [], expressionRefs: [] },
  });
  const plan: ChartJoinPlan = {
    local: [
      { coin: 'BTC', outcome: 'differs', here: chart('BTC', '4h'), account: chart('BTC', '1d') },
      { coin: 'SOL', outcome: 'send' },
      {
        coin: 'xyz:BRENTOIL',
        outcome: 'differs',
        here: chart('xyz:BRENTOIL', '1h'),
        account: chart('xyz:BRENTOIL', '15m'),
      },
    ],
    fromAccount: [],
  };

  let fixture: ComponentFixture<ChartJoinModalComponent>;
  let modal: ChartJoinModalComponent;
  let modalCtrl: { dismissed: { data: unknown; role?: string }[] };

  /** Les groupes de boutons radio, un par paire qui diffère, dans l'ordre de l'écran. */
  const groups = () =>
    fixture.debugElement
      .queryAll(By.css('ion-radio-group'))
      .map((group) => group.componentInstance as IonRadioGroupStub);

  beforeEach(() => {
    fixture = TestBed.createComponent(ChartJoinModalComponent);
    fixture.componentRef.setInput('plan', plan);
    fixture.detectChanges();
    modal = fixture.componentInstance;
    modalCtrl = TestBed.inject(ModalController) as unknown as typeof modalCtrl;
    modalCtrl.dismissed.length = 0;
  });

  it('lists only the pairs that differ, each side summed up', () => {
    expect(
      modal.pairs().map((pair) => [pair.coin, pair.here.split(',')[0], pair.account.split(',')[0]]),
    ).toEqual([
      ['BTC', '4H · no indicators', '1D · no indicators'],
      ['xyz:BRENTOIL', '1H · no indicators', '15m · no indicators'],
    ]);
  });

  it('puts each side summary inside the radio that keeps it', () => {
    const btc = fixture.debugElement.query(By.css('section.pair'));
    const radios = btc
      .queryAll(By.css('ion-radio'))
      .map((radio) => [
        (radio.componentInstance as IonRadioStub).value,
        [...(radio.nativeElement as HTMLElement).querySelectorAll('span')]
          .map((part) => part.textContent?.trim().split(',')[0])
          .join(' | '),
      ]);

    expect(radios).toEqual([
      ['device', 'This device | 4H · no indicators'],
      ['account', 'Your account | 1D · no indicators'],
    ]);
  });

  it('names each radio by its side and its summary, for a screen reader', () => {
    const names = fixture.debugElement
      .queryAll(By.css('ion-radio'))
      .map(
        (radio) => (radio.nativeElement as HTMLElement).getAttribute('aria-label')?.split(',')[0],
      );

    expect(names).toEqual([
      'This device: 4H · no indicators',
      'Your account: 1D · no indicators',
      'This device: 1H · no indicators',
      'Your account: 15m · no indicators',
    ]);
  });

  it('checks the account for every pair on opening', () => {
    expect(groups().map((group) => group.value)).toEqual(['account', 'account']);
  });

  it('takes the side picked on the screen for its own pair only', async () => {
    groups()[1].ionChange.emit({ detail: { value: 'device' } });
    fixture.detectChanges();

    expect(groups().map((group) => group.value)).toEqual(['account', 'device']);
    await modal.confirm();
    expect(modalCtrl.dismissed[0].data).toEqual(
      new Map([
        ['BTC', 'account'],
        ['xyz:BRENTOIL', 'device'],
      ]),
    );
  });

  it('keeps the account for every pair left unchosen', async () => {
    modal.choose('xyz:BRENTOIL', 'device');

    await modal.confirm();

    expect(modalCtrl.dismissed).toEqual([
      {
        data: new Map([
          ['BTC', 'account'],
          ['xyz:BRENTOIL', 'device'],
        ]),
        role: 'confirm',
      },
    ]);
  });

  it('ignores a value that is neither side', async () => {
    modal.choose('BTC', 'both');

    await modal.confirm();

    expect((modalCtrl.dismissed[0].data as Map<string, string>).get('BTC')).toBe('account');
  });

  it('sends nothing when put off', async () => {
    await modal.cancel();

    expect(modalCtrl.dismissed).toEqual([{ data: undefined, role: 'cancel' }]);
  });
});
