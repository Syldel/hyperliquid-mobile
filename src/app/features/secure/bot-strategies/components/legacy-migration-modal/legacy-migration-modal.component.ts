import { Component, computed, inject, input, ChangeDetectionStrategy } from '@angular/core';
import {
  IonButton,
  IonButtons,
  IonContent,
  IonHeader,
  IonIcon,
  IonItem,
  IonLabel,
  IonList,
  IonNote,
  IonTitle,
  IonToolbar,
  ModalController,
} from '@ionic/angular/standalone';
import { TradingPair } from '@models/user.interface';
import { migrateLegacyPair } from '@syldel/trading-shared-types';
import { addIcons } from 'ionicons';
import { closeOutline, swapHorizontalOutline } from 'ionicons/icons';

/** Ce que la modale rend quand l'utilisateur accepte la migration. */
export interface LegacyMigrationResult {
  pair: TradingPair;
}

/**
 * ============================================================================
 * 🔁 MIGRER UNE PAIRE DE L'ANCIENNE FORME (trading-shared-types 0.36.0)
 *
 * Depuis 0.36.0, le bot refuse une paire écrite à l'ancienne — `rules`,
 * `latent` et `protective` à plat, `exitBehavior` sur la paire — et ne la
 * trade plus. La traduction est `migrateLegacyPair`, pure et partagée : la
 * même fonction que les tests du bot éprouvent sur son vrai moteur.
 *
 * Elle n'est **jamais appliquée en silence** : cette modale montre chacun de
 * ses choix, en phrases, avant que rien ne soit écrit. Une migration qui
 * changerait une configuration de trading sans le dire serait une défaillance
 * muette — et elle en change, à dessein (une protection désactivée qui l'est
 * désormais vraiment, un côté sans règles qui ne ferme plus sa position).
 *
 * Accepter rend la paire migrée ; c'est la page qui l'écrit sur le compte, par
 * la même écriture que toute modification de la paire (`PUT /pairs/:id`, à la
 * version lue, depuis l'étape 5a).
 * ============================================================================
 */
@Component({
  selector: 'app-legacy-migration-modal',
  standalone: true,
  imports: [
    IonHeader,
    IonToolbar,
    IonTitle,
    IonButtons,
    IonButton,
    IonIcon,
    IonContent,
    IonList,
    IonItem,
    IonLabel,
    IonNote,
  ],
  templateUrl: './legacy-migration-modal.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  styleUrls: ['./legacy-migration-modal.component.scss'],
})
export class LegacyMigrationModalComponent {
  private readonly modalCtrl = inject(ModalController);

  readonly pair = input.required<TradingPair>();

  /** La migration, calculée une fois par paire : rien n'est écrit ici. */
  readonly migration = computed(() => migrateLegacyPair(this.pair()));

  constructor() {
    addIcons({ closeOutline, swapHorizontalOutline });
  }

  dismiss(): void {
    void this.modalCtrl.dismiss(null, 'cancel');
  }

  confirm(): void {
    const result: LegacyMigrationResult = { pair: this.migration().pair };
    void this.modalCtrl.dismiss(result, 'confirm');
  }
}
