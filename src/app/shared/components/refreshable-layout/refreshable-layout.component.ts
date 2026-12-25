import { DatePipe, NgTemplateOutlet } from '@angular/common';
import {
  Component,
  computed,
  contentChild,
  effect,
  inject,
  input,
  OnInit,
  output,
  signal,
  TemplateRef,
  untracked,
  ChangeDetectionStrategy,
} from '@angular/core';
import { AuthService } from '@auth/auth.service';
import {
  IonButton,
  IonContent,
  IonIcon,
  IonNote,
  IonRefresher,
  IonRefresherContent,
  IonSpinner,
  ModalController,
} from '@ionic/angular/standalone';
import { AppLifecycleService } from '@services/app-lifecycle.service';
import { addIcons } from 'ionicons';
import {
  alertCircleOutline,
  fileTrayOutline,
  lockClosedOutline,
  logInOutline,
} from 'ionicons/icons';
import { firstValueFrom, Observable } from 'rxjs';
import { LoginModalPage } from '../login-modal/login-modal.page';
import { PageHeaderComponent, StartButtonType } from '../page-header/page-header.component';
import { loadFailureReason } from './load-failure-reason';

export interface PageHeaderParams {
  startButton?: StartButtonType;
  defaultHref?: string;
}

@Component({
  selector: 'app-refreshable-layout',
  standalone: true,
  imports: [
    PageHeaderComponent,
    IonContent,
    IonRefresher,
    IonRefresherContent,
    IonSpinner,
    IonIcon,
    IonButton,
    IonNote,
    NgTemplateOutlet,
    DatePipe,
  ],
  templateUrl: './refreshable-layout.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  styleUrls: ['./refreshable-layout.component.scss'],
})
export class RefreshableLayoutComponent<T> implements OnInit {
  private readonly modalCtrl = inject(ModalController);
  private readonly authService = inject(AuthService);
  private readonly lifecycle = inject(AppLifecycleService);

  title = input.required<string>();
  /**
   * Ce que la page charge. `null` : elle ne sait pas encore **quoi** charger — Open Orders et Perp
   * Summary attendent la sélection des dex, lue dans le stockage. Le layout montre alors son indicateur
   * de chargement et ne charge rien.
   *
   * Ces pages rendaient jusqu'au 2026-11-15 un `of([])` d'attente, que le layout prenait pour une
   * réponse : « No open order found » s'affichait tant que le stockage n'avait pas répondu — 150 ms
   * mesurées en ralentissant le stockage d'autant, alors que le compte avait deux ordres ouverts.
   */
  fetchFn = input.required<(() => Promise<T> | Observable<T>) | null>();
  /**
   * Ce que fait le tirer-pour-rafraîchir, s'il doit faire plus que `fetchFn` — passer les caches, par
   * exemple (watchlist-detail). Sans lui, le geste rappelle `fetchFn`, comme avant.
   */
  refreshFn = input<(() => Promise<T> | Observable<T>) | null>(null);
  /**
   * Relire à chaque retour au premier plan. `false` pour une page qui en décide elle-même : Perp Summary
   * se limite à une relecture par minute, et le layout la contournait en rechargeant de toute façon.
   */
  reloadOnForeground = input(true);
  emptyIcon = input<string>('file-tray-outline');
  emptyMessage = input<string>('No data found');
  /**
   * Ce que la page sait de sa liste, quand elle peut changer sans chargement : la watchlist, qu'une
   * synchronisation en tâche de fond remplit sur un appareil neuf (étape 5d). Sans lui, la liste
   * est vide ou non selon le dernier chargement.
   */
  empty = input<boolean | null>(null);
  requiresAuth = input<boolean>(false);
  pageHeaderParams = input<PageHeaderParams>({});

  dataLoaded = output<T>();

  data = signal<T | null>(null);
  isLoading = signal(false);
  isRefreshing = signal(false);

  /** En chargement, ou en attente de savoir quoi charger : dans les deux cas, rien à affirmer encore. */
  readonly showSpinner = computed(() => this.isLoading() || this.fetchFn() === null);

  /**
   * Le dernier chargement a échoué, et pourquoi ; `null` sinon.
   *
   * Un échec se lisait comme une liste vide jusqu'au 2026-12-08 : un toast de 3 secondes, puis « No open
   * order found », ou un PnL de 0.00 (vu sur Trade History, API injoignable). Il reste donc à l'écran :
   *
   * - **un chargement raté remplace le contenu** : la page a pu changer de question entre-temps (période,
   *   dex, ordre qui vient de partir), et l'ancienne réponse y répondrait de travers ;
   * - **un tirer-pour-rafraîchir raté (`stale`) le garde** — même question —, et dit de quand il date.
   */
  readonly failure = signal<{ reason: string; stale: boolean } | null>(null);
  readonly readAt = signal<number | null>(null);

  /**
   * Ce que la page montre est une réponse. Sinon — en cours, ou échoué —, un total ou un compte calculé
   * par la page dans ses filtres ne veut rien dire : ni « 0.00 », ni « All (0) ».
   */
  readonly hasAnswer = computed(
    () => !this.showSpinner() && this.readAt() !== null && this.failure()?.stale !== false,
  );

  readonly isLoggedIn = computed(() => this.authService.isLoggedIn());

  readonly endButtonsTpl = contentChild<TemplateRef<unknown>>('endButtons');

  constructor() {
    effect(() => {
      const fn = this.fetchFn();
      if (this.reloadOnForeground()) this.lifecycle.foregroundCount();
      if (fn === null) return;
      if (this.requiresAuth() && !this.authService.isLoggedIn()) return;
      untracked(() => this.load(false, fn));
    });
  }

  async ngOnInit() {
    addIcons({ fileTrayOutline, alertCircleOutline, lockClosedOutline, logInOutline });
  }

  async onRefresh(event: CustomEvent) {
    const fn = this.refreshFn() ?? this.fetchFn();
    // Rien à relire tant que la page ne sait pas quoi charger : le chargement partira de lui-même.
    if (fn !== null) await this.load(true, fn);
    (event.target as HTMLIonRefresherElement).complete();
  }

  async retry(): Promise<void> {
    const refresh = this.failure()?.stale === true;
    const fn = (refresh ? this.refreshFn() : null) ?? this.fetchFn();
    if (fn !== null) await this.load(refresh, fn);
  }

  isEmpty(): boolean {
    const known = this.empty();
    if (known !== null) return known;
    const d = this.data();
    return Array.isArray(d) ? d.length === 0 : d === null;
  }

  /**
   * Numéro du dernier chargement lancé. Seul celui-là a le droit de s'afficher.
   *
   * Deux chargements peuvent être en vol à la fois : un changement de dex pendant une lecture lente, un
   * retour au premier plan pendant un tirer-pour-rafraîchir. Les réponses s'appliquaient dans leur
   * **ordre d'arrivée** : mesuré le 2026-11-15 sur Open Orders, une lecture lente de l'ancienne
   * sélection (800 ms) lancée 50 ms avant une rapide de la nouvelle (100 ms) remplaçait celle-ci à
   * l'écran, sous le sélecteur qui affichait la nouvelle — et sans le moindre signe. Le premier fini
   * éteignait aussi l'indicateur, alors que l'autre était encore en cours. Même garde que le `loadToken`
   * du chart de watchlist-detail.
   */
  private loadToken = 0;

  private async load(isRefresh: boolean, fn: () => Promise<T> | Observable<T>) {
    const token = ++this.loadToken;
    if (isRefresh) {
      this.isRefreshing.set(true);
    } else {
      this.isLoading.set(true);
    }

    try {
      const result = await this.toPromise(fn());
      // Dépassé : une réponse plus récente est attendue, ou déjà affichée.
      if (token !== this.loadToken) return;
      this.data.set(result);
      this.readAt.set(Date.now());
      this.failure.set(null);
      this.dataLoaded.emit(result);
    } catch (e) {
      if (token !== this.loadToken) {
        // Son résultat n'aurait pas été affiché : rien à l'écran, mais une trace.
        console.warn('[RefreshableLayout] superseded load failed', e);
        return;
      }
      // L'écran dit la raison en une phrase ; la cause entière est ici.
      console.error('[RefreshableLayout] load failed', e);
      // Rafraîchir ne fait pas réapparaître un contenu qu'un chargement raté avait retiré.
      this.failure.set({ reason: loadFailureReason(e), stale: isRefresh && this.hasAnswer() });
    } finally {
      // Seul le dernier chargement rend la main : éteindre l'indicateur plus tôt ferait lire comme
      // définitif ce qu'un chargement encore en cours va remplacer.
      if (token === this.loadToken) {
        this.isLoading.set(false);
        this.isRefreshing.set(false);
      }
    }
  }

  private toPromise<T>(value: Promise<T> | Observable<T>): Promise<T> {
    if (value instanceof Observable) {
      return firstValueFrom(value);
    }
    return value;
  }

  async openLoginModal() {
    const modal = await this.modalCtrl.create({
      component: LoginModalPage,
      cssClass: 'login-modal',
    });

    await modal.present();

    modal.onDidDismiss().then((result) => {
      const fn = this.fetchFn();
      if (result.data && fn !== null) {
        this.load(false, fn);
      }
    });
  }
}
