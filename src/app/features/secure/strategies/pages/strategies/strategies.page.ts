import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  signal,
  untracked,
} from '@angular/core';
import { AuthService } from '@auth/auth.service';
import { NgTemplateOutlet } from '@angular/common';
import {
  ActionSheetController,
  AlertController,
  IonButton,
  IonFab,
  IonFabButton,
  IonIcon,
  IonItem,
  IonLabel,
  IonList,
  IonNote,
  IonSegment,
  IonSegmentButton,
  IonSpinner,
  ModalController,
  ToastController,
} from '@ionic/angular/standalone';
import { LoginModalPage } from '@shared/components/login-modal/login-modal.page';
import { RefreshableLayoutComponent } from '@shared/components/refreshable-layout/refreshable-layout.component';
import { PairsApiService } from '@services/pairs-api.service';
import { addIcons } from 'ionicons';
import { addOutline, clipboardOutline, copyOutline, ellipsisHorizontal } from 'ionicons/icons';
import { firstValueFrom, from, timeout } from 'rxjs';
import { WatchlistService } from '../../../watchlist/services/watchlist.service';
import { isNewerThanThisBuild } from '../../../watchlist/utils/watchlist-store.util';
import { MarketplaceTabComponent } from '../../components/marketplace-tab/marketplace-tab.component';
import { SyncLogModalComponent } from '@shared/components/sync-log-modal/sync-log-modal.component';
import { SyncStatusBarComponent } from '@shared/components/sync-status-bar/sync-status-bar.component';
import {
  describeJoinPlan,
  syncStatusOf,
  type SyncAction,
} from '../../domain/library-sync-status.util';
import { describeDeletion } from '../../domain/strategy-deletion.util';
import { documentSummary, originLine } from '../../domain/strategy-summary.util';
import { StrategyBuilderModalComponent } from '../../components/strategy-builder-modal/strategy-builder-modal.component';
import { StrategyImportModalComponent } from '../../components/strategy-import-modal/strategy-import-modal.component';
import { type StrategyDocument } from '../../models/strategy-document.model';
import { StrategyLibrarySyncService } from '../../services/strategy-library-sync.service';
import { StrategyImportService, type ImportReview } from '../../services/strategy-import.service';
import { StrategyLibraryService } from '../../services/strategy-library.service';
import { StrategyPublishingService } from '../../services/strategy-publishing.service';
import { documentsToWrite, exportStrategies } from '../../domain/strategy-transfer.util';

/** Attente du compte — paires, marketplace — avant de confirmer une suppression sans les nommer. */
const ACCOUNT_TIMEOUT_MS = 2_000;

/**
 * Bibliothèque de stratégies : point d'entrée unique pour créer, rouvrir et
 * dupliquer une stratégie.
 *
 * Les charts de la watchlist n'en garderont qu'une référence (`strategyRefs`),
 * jamais une copie — c'est donc ici que vit la seule version de chacune.
 *
 * Depuis l'étape 5c (2026-12-01), c'est aussi ici que la synchronisation avec
 * le compte se voit : une ligne d'état en haut, ce qui n'est pas encore parti
 * sous chaque document, et le journal de ce qu'elle a fait.
 */
@Component({
  selector: 'app-strategies',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    RefreshableLayoutComponent,
    IonList,
    IonItem,
    IonLabel,
    IonNote,
    IonIcon,
    IonFab,
    IonFabButton,
    IonButton,
    IonSegment,
    IonSegmentButton,
    IonSpinner,
    MarketplaceTabComponent,
    NgTemplateOutlet,
    SyncStatusBarComponent,
  ],
  templateUrl: './strategies.page.html',
  styleUrls: ['./strategies.page.scss'],
})
export class StrategiesPage {
  private readonly library = inject(StrategyLibraryService);
  private readonly importer = inject(StrategyImportService);
  private readonly sync = inject(StrategyLibrarySyncService);
  private readonly auth = inject(AuthService);
  private readonly modalCtrl = inject(ModalController);
  private readonly actionSheetCtrl = inject(ActionSheetController);
  private readonly toastCtrl = inject(ToastController);
  private readonly alertCtrl = inject(AlertController);
  private readonly pairsApi = inject(PairsApiService);
  private readonly watchlist = inject(WatchlistService);
  readonly publishing = inject(StrategyPublishingService);

  /** La bibliothèque de l'utilisateur, ou ce que les comptes publient (étape 5e2b). */
  readonly tab = signal<'library' | 'marketplace'>('library');

  readonly documents = signal<StrategyDocument[]>([]);
  readonly fetchFn = signal(() => this.library.load());
  /** Tirer pour rafraîchir passe par le compte quand il y a un jeton : c'est le geste « synchroniser ». */
  readonly refreshFn = signal(() => this.sync.sync().then(() => this.library.load()));

  /** La phrase et le geste de la ligne d'état. Sans bibliothèque chargée, rien à dire encore. */
  readonly status = computed(() => {
    const library = this.library.library();
    if (!library) return null;
    return syncStatusOf({
      loggedIn: this.auth.isLoggedIn(),
      library,
      phase: this.sync.phase(),
      problems: this.sync.problems().size,
      missing: this.sync.missing().length,
      now: Date.now(),
    });
  });

  /** Les documents qui attendent d'être envoyés, une fois la bibliothèque liée au compte. */
  private readonly notSyncedIds = computed(() => {
    const library = this.library.library();
    if (!library?.account) return new Set<string>();
    return new Set(
      library.entries
        .filter((entry) => entry.pending === 'write')
        .map((entry) => entry.document.id),
    );
  });

  constructor() {
    addIcons({ addOutline, ellipsisHorizontal, copyOutline, clipboardOutline });

    // Un passage terminé a pu changer la bibliothèque — un document arrivé du compte, une copie
    // « (conflict …) » — sans aucun geste sur cette page : la liste est redemandée à la mise en
    // page, comme après un geste (voir `reload`). Seule la phase est suivie : recharger ne la
    // change pas, et ne relance donc rien.
    effect(() => {
      if (this.sync.phase().kind === 'synced') untracked(() => this.reload());
    });
  }

  /** À chaque arrivée sur la page : relire le compte, s'il y a un jeton. */
  ionViewWillEnter(): void {
    void this.sync.sync();
    void this.publishing.refresh();
  }

  problemOf(id: string): string | undefined {
    return this.sync.problems().get(id);
  }

  isNotSynced(id: string): boolean {
    return this.notSyncedIds().has(id);
  }

  actionLabel(action: SyncAction): string {
    switch (action) {
      case 'sign-in':
        return 'Sign in';
      case 'sync':
        return 'Sync now';
      case 'retry':
        return 'Retry';
      case 'review-join':
      case 'review-missing':
        return 'Review';
    }
  }

  async runStatusAction(action: SyncAction): Promise<void> {
    switch (action) {
      case 'sign-in':
        return this.signIn();
      case 'sync':
      case 'retry':
        return this.sync.sync();
      case 'review-join':
        return this.reviewJoin();
      case 'review-missing':
        return this.reviewMissing();
    }
  }

  async openLog(): Promise<void> {
    const journal = this.library.library()?.journal ?? [];
    const modal = await this.modalCtrl.create({
      component: SyncLogModalComponent,
      componentProps: { journal: () => journal, collection: () => 'library' },
    });
    await modal.present();
    await this.library.markJournalRead();
  }

  /** La connexion relance la synchronisation d'elle-même : le service suit l'arrivée du jeton. */
  private async signIn(): Promise<void> {
    const modal = await this.modalCtrl.create({
      component: LoginModalPage,
      cssClass: 'login-modal',
    });
    await modal.present();
  }

  /**
   * La jonction, décidée explicite le 2026-11-23 : la bibliothèque de cet appareil rejoint le
   * compte une fois, après que l'utilisateur a vu ce qui partirait et ce qui deviendrait une copie.
   */
  private async reviewJoin(): Promise<void> {
    const phase = this.sync.phase();
    if (phase.kind !== 'join-needed') return;

    const alert = await this.alertCtrl.create({
      header: 'Sync with your account',
      message: describeJoinPlan(phase.plan),
      buttons: [
        { text: 'Not now', role: 'cancel' },
        { text: 'Send', role: 'confirm' },
      ],
    });
    await alert.present();

    const { role } = await alert.onDidDismiss();
    if (role === 'confirm') await this.sync.confirmJoin();
  }

  /**
   * Des documents synchronisés autrefois que le compte n'a plus, sans trace : une trace purgée
   * après 90 jours, ou un compte vidé. Les deux se ressemblent ; l'utilisateur tranche.
   */
  private async reviewMissing(): Promise<void> {
    const missing = this.sync.missing();
    if (missing.length === 0) return;

    const names = missing.map((document) => `“${document.name}”`).join(', ');
    const [was, it] = missing.length === 1 ? ['was', 'it'] : ['were', 'them'];
    const alert = await this.alertCtrl.create({
      header: 'No longer on your account',
      message:
        `${names} ${was} synced with your account before, and the account no longer holds ${it}, ` +
        'not even as a deletion: deleted on another device more than 90 days ago, or the account ' +
        `was emptied. Remove ${it} here, or send ${it} back?`,
      buttons: [
        { text: 'Not now', role: 'cancel' },
        { text: 'Send back', role: 'send-back' },
        { text: 'Remove here', role: 'destructive' },
      ],
    });
    await alert.present();

    const { role } = await alert.onDidDismiss();
    if (role === 'send-back') await this.sync.resolveMissing('send-back');
    if (role === 'destructive') await this.sync.resolveMissing('remove');
    this.reload();
  }

  onDataLoaded(documents: StrategyDocument[]): void {
    this.documents.set(documents);
  }

  /**
   * Redemande la liste **à la mise en page**, jamais à soi-même.
   *
   * `RefreshableLayoutComponent` garde sa propre copie des données, et c'est
   * elle qui choisit entre « No strategy yet » et le contenu projeté
   * (`@if (!isEmpty())`). Écrire dans `documents` sans la prévenir laissait donc
   * la page vide après la création de la **première** stratégie : la liste était
   * bien construite, mais sous un `@if` resté faux, et seul un tirer-pour-
   * rafraîchir la faisait apparaître. Même défaut en miroir à la suppression de
   * la dernière, où le message d'absence ne revenait pas.
   *
   * Remplacer `fetchFn` relance l'effet de la mise en page, qui recharge et
   * réémet `dataLoaded` — une seule source de vérité, et l'idiome déjà employé
   * par `open-orders` après une action.
   */
  private reload(): void {
    this.fetchFn.set(() => this.library.load());
  }

  readonly originLine = originLine;

  /** Libellés des branches réellement renseignées — résumé tenant sur une ligne. */
  branchSummary(document: StrategyDocument): string {
    return documentSummary(document);
  }

  /**
   * Rien n'est rangé avant le premier « Save » : jusqu'au 2026-12-06, « + » puis « Cancel » laissait
   * une « New strategy » vide, envoyée au compte et aux autres appareils. Sans wallet, `draft` lève
   * ici, avant d'ouvrir un éditeur dont le travail n'aurait nulle part où aller.
   */
  async create(): Promise<void> {
    let draft: StrategyDocument;
    try {
      draft = await this.library.draft('New strategy');
    } catch {
      await this.toast('Could not create the strategy — the library could not be written.');
      return;
    }
    await this.openBuilder(draft, true);
  }

  async openBuilder(document: StrategyDocument, isNew = false): Promise<void> {
    const modal = await this.modalCtrl.create({
      component: StrategyBuilderModalComponent,
      componentProps: { initialDocument: () => document, isNew: () => isNew },
    });
    await modal.present();
    await modal.onDidDismiss();

    this.reload();
  }

  async openActions(document: StrategyDocument, event: Event): Promise<void> {
    event.stopPropagation();

    const { publishing } = this;
    const mark = publishing.markOf(document.id);
    const sheet = await this.actionSheetCtrl.create({
      header: document.name,
      // Sans ça, un compte illisible se lirait comme un compte sans droit de publier.
      subHeader: publishing.rightsUnknown()
        ? 'Your account could not be read: publishing is not offered for now.'
        : undefined,
      buttons: [
        ...(publishing.canPublish() && (mark === null || mark.changed)
          ? [{ text: mark ? 'Publish the changes' : 'Publish', role: 'publish' }]
          : []),
        ...(publishing.canUnpublish() && mark ? [{ text: 'Unpublish', role: 'unpublish' }] : []),
        { text: 'Duplicate', role: 'duplicate' },
        { text: 'Copy as JSON', role: 'copy' },
        { text: 'Delete', role: 'destructive' },
        { text: 'Cancel', role: 'cancel' },
      ],
    });
    await sheet.present();

    const { role } = await sheet.onDidDismiss();

    // La copie ne touche pas la bibliothèque : elle a son propre compte rendu,
    // et elle n'a rien à faire dans le `try` qui garde les écritures.
    if (role === 'copy') {
      await this.copy([document], `“${document.name}”`);
      return;
    }

    if (role === 'publish') {
      if ((await publishing.publish(document)) === 'describe') await this.openBuilder(document);
      return;
    }
    if (role === 'unpublish') {
      const listing = publishing.listingOf(document.id);
      if (listing) await publishing.unpublish(listing);
      return;
    }

    if (role === 'destructive' && !(await this.confirmDeletion(document))) return;

    try {
      if (role === 'duplicate') await this.library.duplicate(document.id);
      if (role === 'destructive' && !(await this.library.remove(document))) {
        await this.toast(
          `“${document.name}” was not deleted: it just changed on another device.`,
          'warning',
        );
      }
    } catch {
      // Sans ça, la liste se redessinait inchangée et le geste paraissait
      // simplement ignoré — le pire des deux, puisqu'une suppression qui semble
      // avoir eu lieu se refait.
      await this.toast('Nothing changed — the library could not be written.');
    }

    this.reload();
  }

  /** Supprimer gagne tous les appareils et ne se défait pas : on dit ce que ça touche, et on demande. */
  private async confirmDeletion(document: StrategyDocument): Promise<boolean> {
    const entry = this.library.entryOf(document.id);
    const onAccount = (entry?.base ?? 0) > 0;
    const [pairs, charts, published] = await Promise.all([
      this.pairsMadeFrom(document.id),
      this.chartsShowing(document.id),
      this.publishedVersion(document.id, onAccount),
    ]);

    const alert = await this.alertCtrl.create({
      header: `Delete “${document.name}”?`,
      message: describeDeletion({ onAccount, pairs, charts, published }).join('\n'),
      cssClass: 'alert--lines',
      buttons: [
        { text: 'Cancel', role: 'cancel' },
        { text: 'Delete', role: 'destructive' },
      ],
    });
    await alert.present();
    return (await alert.onDidDismiss()).role === 'destructive';
  }

  /** `null` : sans jeton, ou faute de réponse du compte. La suppression n'attend pas après lui. */
  private async pairsMadeFrom(id: string): Promise<string[] | null> {
    if (!this.auth.isLoggedIn()) return null;
    try {
      const pairs = await firstValueFrom(this.pairsApi.list().pipe(timeout(ACCOUNT_TIMEOUT_MS)));
      return pairs.filter((pair) => pair.provenance?.strategyId === id).map((pair) => pair.name);
    } catch {
      return null;
    }
  }

  /** Un document que le compte n'a jamais eu n'a pas pu être publié : rien à demander. */
  private async publishedVersion(
    id: string,
    onAccount: boolean,
  ): Promise<number | null | 'unknown'> {
    if (!onAccount) return null;
    if (!this.auth.isLoggedIn()) return 'unknown';
    try {
      return await firstValueFrom(
        from(this.publishing.publishedVersion(id)).pipe(timeout(ACCOUNT_TIMEOUT_MS)),
      );
    } catch {
      return 'unknown';
    }
  }

  private async chartsShowing(id: string): Promise<string[] | null> {
    try {
      const items = await this.watchlist.load();
      // Un chart venu d'un build plus récent n'est pas lu : il peut montrer cette stratégie, ce
      // build ne sait pas le dire. « On ne sait pas » plutôt qu'une liste qui l'oublierait.
      if (items.some(isNewerThanThisBuild)) return null;
      return items
        .filter((item) => item.layout.strategyRefs.some((ref) => ref.strategyId === id))
        .map((item) => item.coin);
    } catch {
      return null;
    }
  }

  // ── Transfert par le presse-papier ────────────────────────────────────────

  /**
   * Copie une stratégie, ou toute la bibliothèque, en JSON.
   *
   * ⚠️ `writeText` peut être refusé — contexte non sécurisé, permission niée.
   * L'échec est **dit** : un bouton « Copy » qui ne copie rien et ne proteste
   * pas laisserait coller l'ancien contenu du presse-papier dans une IA, ou
   * croire la sauvegarde faite.
   */
  async copy(documents: readonly StrategyDocument[], what: string): Promise<void> {
    if (documents.length === 0) {
      await this.toast('Nothing to copy — the library is empty.');
      return;
    }

    try {
      await navigator.clipboard.writeText(exportStrategies(documents));
    } catch {
      await this.toast('The clipboard refused the copy — nothing was written to it.');
      return;
    }

    await this.toast(`${what} copied as JSON.`, 'success');
  }

  copyAll(): Promise<void> {
    const documents = this.documents();
    return this.copy(
      documents,
      documents.length === 1 ? '1 strategy' : `${documents.length} strategies`,
    );
  }

  /**
   * Importe ce que l'utilisateur colle, une fois qu'il a relu ce que l'app en a compris.
   *
   * Le texte est **saisi dans une alerte** plutôt que lu par
   * `navigator.clipboard.readText()` : la lecture du presse-papier demande une
   * permission que bien des contextes refusent, et un import qui échoue au
   * moment précis où on veut récupérer ses stratégies serait le pire endroit
   * pour dépendre d'elle. Une zone de texte marche partout.
   */
  async pasteImport(): Promise<void> {
    const alert = await this.alertCtrl.create({
      header: 'Import strategies',
      message: 'Paste the JSON of one strategy, or of a whole library export.',
      inputs: [{ name: 'json', type: 'textarea', placeholder: '{ "name": …, "block": … }' }],
      buttons: [
        { text: 'Cancel', role: 'cancel' },
        { text: 'Import', role: 'confirm' },
      ],
    });
    await alert.present();

    const { data, role } = await alert.onDidDismiss<{ values?: { json?: string } }>();
    if (role !== 'confirm') return;

    const text = data?.values?.json?.trim() ?? '';
    if (!text) {
      await this.toast('Nothing was pasted.');
      return;
    }

    let review: ImportReview;
    try {
      review = await this.importer.read(text, this.documents());
    } catch (error) {
      // Un texte imbriqué au point d'épuiser la pile, par exemple : rien n'est entré, ça se dit.
      await this.toast(`Nothing imported — this text could not be read (${error}).`);
      return;
    }

    // Rien ne s'écrit avant d'avoir été relu : un 9 à la place d'un 21 est valide, et seul celui
    // qui a demandé la stratégie peut le voir.
    const modal = await this.modalCtrl.create({
      component: StrategyImportModalComponent,
      componentProps: { review: () => review },
    });
    await modal.present();
    if ((await modal.onDidDismiss()).role !== 'confirm') return;

    const toWrite = documentsToWrite(review.decisions);
    let written: StrategyDocument[];
    try {
      written = await this.library.importMissing(toWrite);
    } catch {
      await this.toast('Nothing changed — the library could not be written.');
      return;
    }

    this.reload();
    await this.toast(...importOutcome(written.length, toWrite.length));
  }

  private async toast(
    message: string,
    color: 'danger' | 'success' | 'warning' = 'danger',
  ): Promise<void> {
    const toast = await this.toastCtrl.create({ message, color, duration: 4000 });
    await toast.present();
  }
}

/**
 * Ce que l'import a écrit, en une phrase. Tout le reste — refus, copies, « déjà là » — vient d'être
 * lu dans la modale.
 *
 * Moins d'écritures que prévu : la synchronisation a rangé la même stratégie pendant la relecture,
 * et `importMissing` n'écrase jamais.
 */
export function importOutcome(written: number, expected: number): [string, 'success' | 'warning'] {
  const count = written === 1 ? '1 strategy' : `${written} strategies`;
  return written === expected
    ? [`${count} imported.`, 'success']
    : [
        `${count} imported, ${expected - written} not written: already in the library since.`,
        'warning',
      ];
}
