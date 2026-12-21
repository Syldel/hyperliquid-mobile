import { ChangeDetectionStrategy, Component, computed, inject, input, signal } from '@angular/core';
import {
  IonButton,
  IonButtons,
  IonContent,
  IonHeader,
  IonItem,
  IonRadio,
  IonRadioGroup,
  IonTitle,
  IonToolbar,
  ModalController,
} from '@ionic/angular/standalone';
import { describeChartSetup, describeJoinRest } from '../../utils/chart-sync-status.util';
import type { ChartSide } from '../../utils/chart-merge.util';
import type { ChartJoinPair, ChartJoinPlan } from '../../utils/chart-sync.util';

type DifferingPair = Extract<ChartJoinPair, { outcome: 'differs' }>;

/**
 * ============================================================================
 * La première jonction, quand une même paire diffère des deux côtés (étape 5e, 2026-12-21).
 *
 * Un choix par paire, **le compte par défaut** (`docs/watchlist/account-sync.md`, « La première
 * jonction »). Chaque côté est résumé — intervalle, ce qui est tracé, et quand il a changé — : choisir
 * à l'aveugle perdrait un côté sans savoir lequel. Le reste du plan (ce qui part, ce qui arrive) est
 * dit en une phrase : il n'écrase rien.
 *
 * Chaque côté est une ligne à bouton radio qui porte son propre résumé (2026-12-21). Un `ion-segment`
 * l'a précédé : en mode Material, Ionic le dessine en barre d'onglets, qui se lisait comme une
 * navigation, et le résumé, posé au-dessus, était à rapprocher à l'œil de son bouton (retour de
 * l'utilisateur). Chaque bouton porte un `aria-label` : sans lui, l'arbre d'accessibilité de Chromium
 * le laissait sans nom, le libellé glissé dans l'ombre d'`ion-radio` n'y remontant pas (mesuré dans le
 * volet le 2026-12-21).
 *
 * Se ferme sur `confirm` avec les choix, ou sur `cancel` : rien ne part alors, et la ligne d'état
 * continue de le demander.
 * ============================================================================
 */
@Component({
  selector: 'app-chart-join-modal',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    IonHeader,
    IonToolbar,
    IonTitle,
    IonButtons,
    IonButton,
    IonContent,
    IonRadioGroup,
    IonItem,
    IonRadio,
  ],
  templateUrl: './chart-join-modal.component.html',
  styleUrl: './chart-join-modal.component.scss',
})
export class ChartJoinModalComponent {
  private readonly modalCtrl = inject(ModalController);

  readonly plan = input.required<ChartJoinPlan>();

  private readonly now = Date.now();
  private readonly chosen = signal<ReadonlyMap<string, ChartSide>>(new Map());

  readonly pairs = computed(() =>
    this.plan()
      .local.filter((pair): pair is DifferingPair => pair.outcome === 'differs')
      .map((pair) => ({
        coin: pair.coin,
        here: describeChartSetup(pair.here, this.now),
        account: describeChartSetup(pair.account, this.now),
      })),
  );

  readonly rest = computed(() => describeJoinRest(this.plan()));

  sideOf(coin: string): ChartSide {
    return this.chosen().get(coin) ?? 'account';
  }

  choose(coin: string, value: unknown): void {
    if (value !== 'device' && value !== 'account') return;
    this.chosen.update((chosen) => new Map(chosen).set(coin, value));
  }

  confirm(): Promise<boolean> {
    const choices = new Map(this.pairs().map(({ coin }) => [coin, this.sideOf(coin)] as const));
    return this.modalCtrl.dismiss(choices, 'confirm');
  }

  cancel(): Promise<boolean> {
    return this.modalCtrl.dismiss(undefined, 'cancel');
  }
}
