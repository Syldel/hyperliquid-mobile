import { DatePipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { AuthService } from '@auth/auth.service';
import {
  AlertController,
  IonButton,
  IonItem,
  IonLabel,
  IonList,
  IonNote,
  IonSpinner,
  ModalController,
  ToastController,
} from '@ionic/angular/standalone';
import { MarketplaceApiService } from '@services/marketplace-api.service';
import { LoginModalPage } from '@shared/components/login-modal/login-modal.page';
import { RefreshableLayoutComponent } from '@shared/components/refreshable-layout/refreshable-layout.component';
import type { PublishedStrategy } from '@syldel/trading-shared-types';
import { firstValueFrom } from 'rxjs';
import { libraryFailureOf } from '../../domain/library-sync.util';
import { describeImport, importAgainQuestion, listingMark } from '../../domain/marketplace.util';
import { documentSummary } from '../../domain/strategy-summary.util';
import { STRATEGY_DOCUMENT_SCHEMA_VERSION } from '../../models/strategy-document.model';
import { MarketplaceImportService } from '../../services/marketplace-import.service';
import { StrategyLibraryService } from '../../services/strategy-library.service';
import { StrategyPublishingService } from '../../services/strategy-publishing.service';

/** Au-delà, la description se replie : elle peut faire 2 000 caractères, un écran et demi à 360 px. */
const LONG_DESCRIPTION = 180;

/**
 * L'onglet Marketplace de la page Strategies (étape 5e2b) : ce que les comptes publient, et
 * l'importer. Un compte qui en a le droit y retire une fiche, la sienne ou non : c'est le seul
 * chemin vers celle dont la stratégie a été supprimée. Le contenu projeté est le sélecteur d'onglets de la page.
 *
 * Lu du compte à l'ouverture, au tirer-pour-rafraîchir et au retour au premier plan, jamais sur un
 * minuteur. `requiresAuth` du layout n'est pas employé : il cacherait aussi les onglets, et
 * l'utilisateur sans jeton ne pourrait plus revenir à sa bibliothèque.
 */
@Component({
  selector: 'app-marketplace-tab',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    DatePipe,
    IonButton,
    IonItem,
    IonLabel,
    IonList,
    IonNote,
    IonSpinner,
    RefreshableLayoutComponent,
  ],
  templateUrl: './marketplace-tab.component.html',
  styleUrls: ['./marketplace-tab.component.scss'],
})
export class MarketplaceTabComponent {
  private readonly api = inject(MarketplaceApiService);
  private readonly auth = inject(AuthService);
  private readonly importer = inject(MarketplaceImportService);
  private readonly library = inject(StrategyLibraryService);
  readonly publishing = inject(StrategyPublishingService);
  private readonly alertCtrl = inject(AlertController);
  private readonly modalCtrl = inject(ModalController);
  private readonly toastCtrl = inject(ToastController);

  readonly listings = signal<PublishedStrategy[]>([]);
  /** Pourquoi la dernière lecture a échoué. Ce qui était affiché le reste, et l'écran le dit. */
  readonly failure = signal<string | null>(null);
  /** Le compte a refusé le jeton : réessayer ne servirait à rien avant de se reconnecter. */
  private readonly tokenRefused = signal(false);
  readonly importing = signal<ReadonlySet<string>>(new Set());
  readonly expanded = signal<ReadonlySet<string>>(new Set());

  /** Le wallet pour lequel `listings` a été lu : `source` n'est rendu qu'à l'auteur. */
  private readFor: string | null = null;
  private readonly reloads = signal(0);

  readonly needsSignIn = computed(() => !this.auth.isLoggedIn() || this.tokenRefused());

  readonly fetchFn = computed(() => {
    this.reloads();
    const address = this.auth.currentAddress();
    return this.auth.isLoggedIn() ? () => this.load(address) : () => this.signedOut();
  });

  readonly emptyMessage = computed(() => {
    if (!this.auth.isLoggedIn()) return 'Sign in to see the strategies published by the accounts.';
    return this.failure() ? 'The marketplace could not be read.' : 'Nothing is published yet.';
  });

  readonly rows = computed(() => {
    const documents = this.library.documents();
    return this.listings().map((listing) => ({
      listing,
      summary: documentSummary(listing),
      mark: listingMark(listing, documents),
      long: listing.description.length > LONG_DESCRIPTION || /(\n.*){3}/.test(listing.description),
      newer: listing.schemaVersion > STRATEGY_DOCUMENT_SCHEMA_VERSION,
    }));
  });

  reload(): void {
    this.reloads.update((count) => count + 1);
  }

  toggle(publishedId: string): void {
    this.expanded.update((current) => toggled(current, publishedId));
  }

  async signIn(): Promise<void> {
    const modal = await this.modalCtrl.create({
      component: LoginModalPage,
      cssClass: 'login-modal',
    });
    await modal.present();
    await modal.onDidDismiss();
    // Un jeton renouvelé pour le même wallet ne change aucun signal que `fetchFn` suit.
    if (this.tokenRefused()) this.reload();
  }

  async importListing(listing: PublishedStrategy): Promise<void> {
    if (this.importing().has(listing.publishedId)) return;
    this.importing.update((current) => toggled(current, listing.publishedId));
    try {
      const question = importAgainQuestion(listing, await this.library.load());
      if (question && !(await this.confirm(listing.name, question))) return;

      const outcome = await this.importer.importCopy(listing);
      const { message, color } = describeImport(outcome, listing);
      // La fiche affichée n'est plus celle du compte : la relire, pour montrer ce qu'il publie.
      if (outcome.kind === 'gone' || outcome.kind === 'moved') this.reload();
      if (outcome.kind === 'unauthorized') this.tokenRefused.set(true);
      await this.toast(message, color);
    } finally {
      this.importing.update((current) => toggled(current, listing.publishedId));
    }
  }

  async unpublish(listing: PublishedStrategy): Promise<void> {
    if (await this.publishing.unpublish(listing)) this.reload();
  }

  /** Ne lève pas : le layout remplacerait tout par son échec, sans distinguer un jeton refusé d'une panne. */
  private async load(address: string | null): Promise<PublishedStrategy[]> {
    if (this.readFor !== address) this.listings.set([]);
    this.readFor = address;
    try {
      const [listings] = await Promise.all([firstValueFrom(this.api.list()), this.library.load()]);
      this.listings.set(listings);
      this.failure.set(null);
      this.tokenRefused.set(false);
    } catch (error) {
      const failure = libraryFailureOf(error);
      console.error('[Marketplace] list failed', error);
      this.tokenRefused.set(failure.kind === 'unauthorized');
      this.failure.set(
        failure.kind === 'unauthorized'
          ? 'Your session has expired.'
          : 'message' in failure
            ? failure.message
            : 'The account refused the list.',
      );
    }
    return this.listings();
  }

  private async signedOut(): Promise<PublishedStrategy[]> {
    this.listings.set([]);
    this.readFor = null;
    this.failure.set(null);
    this.tokenRefused.set(false);
    return [];
  }

  private async confirm(name: string, message: string): Promise<boolean> {
    const alert = await this.alertCtrl.create({
      header: `Import “${name}”?`,
      message,
      buttons: [
        { text: 'Cancel', role: 'cancel' },
        { text: 'Import', role: 'confirm' },
      ],
    });
    await alert.present();
    return (await alert.onDidDismiss()).role === 'confirm';
  }

  private async toast(message: string, color: string): Promise<void> {
    const toast = await this.toastCtrl.create({ message, color, duration: 5000 });
    await toast.present();
  }
}

function toggled(current: ReadonlySet<string>, value: string): ReadonlySet<string> {
  const next = new Set(current);
  if (!next.delete(value)) next.add(value);
  return next;
}
