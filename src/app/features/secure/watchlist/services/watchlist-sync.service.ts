import { effect, inject, Injectable, untracked } from '@angular/core';
import { AuthService } from '@auth/auth.service';
import { AppLifecycleService } from '@services/app-lifecycle.service';
import { ConfigService } from '@services/config.service';
import { checkChartLayoutDocument } from '@syldel/trading-shared-types';
import { CollectionSync } from '@sync/collection-sync';
import { StrategyLibrarySyncService } from '../../strategies/services/strategy-library-sync.service';
import { StrategyLibraryService } from '../../strategies/services/strategy-library.service';
import type { WatchlistItem } from '../models/watchlist-item.model';
import type { ChartSide } from '../utils/chart-merge.util';
import {
  applyChartJoin,
  chartFailureOf,
  chartJoinAsksNothing,
  chartRules,
  keepOpenCharts,
  planChartJoin,
  type ChartJoinPlan,
  type ChartRecord,
} from '../utils/chart-sync.util';
import type { WalletWatchlist, WatchlistEntry } from '../utils/watchlist-store.util';
import { ChartLayoutApiService } from './chart-layout-api.service';
import { WatchlistService } from './watchlist.service';

/**
 * ============================================================================
 * 🔄 LA WATCHLIST SUR LE COMPTE (étape 5d, 2026-12-21)
 *
 * Le passage est commun aux collections synchronisées (`CollectionSync`) ; ce
 * service lui donne les routes et les règles des charts, et décide **quand** il
 * part. Les gestes ne l'attendent jamais : ils s'écrivent sur l'appareil, et la
 * synchronisation suit en tâche de fond. Voir `docs/watchlist/account-sync.md`.
 *
 * **Un envoi** (rien n'est relu) part :
 * - à la sortie d'un chart, s'il y a quelque chose à envoyer : toutes les
 *   bascules d'une visite font un seul envoi ;
 * - après un geste fait hors d'un chart ouvert — ajouter ou retirer une paire
 *   depuis la page Watchlist —, rare comme un « Save ».
 *
 * **Une lecture** (les stratégies d'abord, puis les charts, puis l'envoi de ce
 * qui attend) part quand une session arrive, au retour de l'app au premier
 * plan, et sur `refresh` (tirer-pour-rafraîchir, « Sync now »). Jamais sur un
 * minuteur.
 *
 * **Un chart ouvert n'est jamais écrit par un passage** (`keepOpenCharts`, dans
 * l'écriture même) ; une lecture demandée pendant qu'un chart est ouvert est
 * faite à sa sortie, à la place de l'envoi.
 * ============================================================================
 */
@Injectable({ providedIn: 'root' })
export class WatchlistSyncService {
  private readonly watchlist = inject(WatchlistService);
  private readonly strategySync = inject(StrategyLibrarySyncService);
  private readonly library = inject(StrategyLibraryService);
  private readonly auth = inject(AuthService);
  private readonly config = inject(ConfigService);
  private readonly lifecycle = inject(AppLifecycleService);

  /**
   * Les charts ouverts, par paire, avec le nombre de pages qui les montrent : la pile d'Ionic peut
   * garder un chart caché sous un autre, vivant, qui réécrira ses listes au prochain geste.
   */
  private readonly openCharts = new Map<string, number>();
  /** Une lecture a été demandée pendant qu'un chart était ouvert : elle part à la sortie. */
  private readOnClose = false;

  private readonly engine = new CollectionSync<
    WatchlistItem,
    ChartRecord,
    WatchlistEntry,
    WalletWatchlist,
    ChartJoinPlan,
    ReadonlyMap<string, ChartSide>
  >({
    logPrefix: '[WatchlistSync]',
    store: {
      walletAddress: () => this.watchlist.walletAddress(),
      read: (address) => this.watchlist.readWallet(address),
      // Les charts ouverts se lisent au moment de l'écriture : un chart ouvert pendant le passage
      // est protégé dès l'écriture suivante.
      update: (address, change) =>
        this.watchlist.updateWallet(address, (watchlist) =>
          keepOpenCharts(watchlist, change(watchlist), new Set(this.openCharts.keys())),
        ),
    },
    api: inject(ChartLayoutApiService),
    rules: chartRules((strategyId) => this.library.getById(strategyId)?.name),
    join: { plan: planChartJoin, asksNothing: chartJoinAsksNothing, apply: applyChartJoin },
    check: (document) => checkChartLayoutDocument(document).map((issue) => issue.message),
    failureOf: chartFailureOf,
    currentAddress: () => this.auth.currentAddress(),
    isLoggedIn: () => this.auth.isLoggedIn(),
    serviceUrl: () => this.config.userServiceUrl,
  });

  readonly phase = this.engine.phase;
  /** Les charts que ni le contrôle du contrat ni le compte n'acceptent, avec la raison. */
  readonly problems = this.engine.problems;
  /** Synchronisés autrefois, absents du compte sans trace : en attente d'une décision. */
  readonly missing = this.engine.missing;

  constructor() {
    this.watchlist.localChanges$.subscribe(({ coin }) => {
      // Un geste dans un chart ouvert part à sa sortie, avec les autres gestes de la visite.
      if (!this.openCharts.has(coin)) void this.send();
    });

    // Un jeton qui arrive — connexion, session restaurée, wallet changé. Un effet, faute
    // d'événement : `AuthService` n'expose que des signaux.
    effect(() => {
      const address = this.auth.currentAddress();
      const loggedIn = this.auth.isLoggedIn();
      if (address && loggedIn) untracked(() => void this.read());
    });

    // Le retour au premier plan, le moment où l'on passe d'un appareil à l'autre. La valeur de
    // départ n'en est pas un : l'app vient de démarrer, et la session s'en charge.
    const atStart = this.lifecycle.foregroundCount();
    effect(() => {
      if (this.lifecycle.foregroundCount() !== atStart) untracked(() => void this.read());
    });
  }

  /**
   * Relit le compte, les stratégies d'abord, puis envoie ce qui attend : le tirer-pour-rafraîchir
   * et « Sync now ». Ne lève jamais : un échec est un état (`phase`).
   */
  refresh(): Promise<void> {
    return this.read();
  }

  /**
   * Une page de chart s'ouvre, **avant** de lire sa configuration : un passage en cours ne
   * l'écrira plus.
   */
  chartOpened(coin: string): void {
    this.openCharts.set(coin, (this.openCharts.get(coin) ?? 0) + 1);
  }

  /** La page du chart est détruite : ses gestes partent, ou la lecture qui a attendu sa sortie. */
  chartClosed(coin: string): void {
    const count = this.openCharts.get(coin) ?? 0;
    if (count === 0) return;
    if (count > 1) this.openCharts.set(coin, count - 1);
    else this.openCharts.delete(coin);

    if (this.openCharts.size === 0 && this.readOnClose) {
      this.readOnClose = false;
      void this.read();
      return;
    }
    void this.send();
  }

  /** L'utilisateur a vu le plan de jonction et l'accepte, avec un choix par paire qui diffère. */
  confirmJoin(choices: ReadonlyMap<string, ChartSide>): Promise<void> {
    return this.engine.confirmJoin(choices);
  }

  /** L'utilisateur a décidé des charts que le compte n'a plus : les retirer, ou les renvoyer. */
  resolveMissing(choice: 'remove' | 'send-back'): Promise<void> {
    return this.engine.resolveMissing(choice);
  }

  private async read(): Promise<void> {
    if (!this.auth.isLoggedIn()) return;
    if (this.openCharts.size > 0) {
      this.readOnClose = true;
      return;
    }
    // Un chart arrivé d'un autre appareil ne doit pas afficher « Unavailable » pour une stratégie
    // que cet appareil n'a simplement pas encore reçue.
    await this.strategySync.sync();
    await this.engine.sync();
  }

  private send(): Promise<void> {
    return this.engine.send();
  }
}
