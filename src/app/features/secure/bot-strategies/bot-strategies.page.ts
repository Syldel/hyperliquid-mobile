import { TitleCasePipe } from '@angular/common';
import {
  Component,
  computed,
  inject,
  resource,
  signal,
  ChangeDetectionStrategy,
} from '@angular/core';
import {
  AlertController,
  IonBadge,
  IonButton,
  IonFab,
  IonFabButton,
  IonIcon,
  IonItem,
  IonItemDivider,
  IonItemGroup,
  IonItemOption,
  IonItemOptions,
  IonItemSliding,
  IonLabel,
  IonList,
  IonNote,
  IonToggle,
  ModalController,
  ToastController,
} from '@ionic/angular/standalone';
import { TradingPair } from '@models/user.interface';
import { BotService } from '@services/bot.service';
import { HyperliquidMarketService } from '@services/hyperliquid-market.service';
import { UserService } from '@services/user.service';
import { PairsApiService } from '@services/pairs-api.service';
import { MenuBasePage } from '@shared/components/base-page/menu-base-page';
import { NoticeComponent } from '@shared/components/notice/notice.component';
import { RefreshableLayoutComponent } from '@shared/components/refreshable-layout/refreshable-layout.component';
import { hlPerpDexOf } from '@syldel/hl-shared-types';
import {
  AccountProfile,
  IExchangeStrategy,
  isLegacyPair,
  MAX_STRATEGY_NAME_LENGTH,
  PairRecord,
} from '@syldel/trading-shared-types';
import { addIcons } from 'ionicons';
import {
  addOutline,
  alertCircleOutline,
  libraryOutline,
  optionsOutline,
  pencilOutline,
  statsChartOutline,
  trashOutline,
} from 'ionicons/icons';
import { firstValueFrom, forkJoin } from 'rxjs';
import { StrategyBuilderModalComponent } from '../strategies/components/strategy-builder-modal/strategy-builder-modal.component';
import {
  ruleBranchesOf,
  toStrategyDocument,
  withBlockRules,
  type StrategyDocument,
} from '../strategies/models/strategy-document.model';
import {
  generateStrategyId,
  StrategyLibraryService,
} from '../strategies/services/strategy-library.service';
import { StrategyLibrarySyncService } from '../strategies/services/strategy-library-sync.service';
import {
  appliedStrategy,
  blockOf,
  describeStrategyChange,
  linkableProvenance,
  pairProvenanceStatus,
  provenanceLine,
  type PairProvenanceStatus,
} from './domain/pair-provenance.util';
import { exchangeCatalogue, resolveStrategyMeta } from './domain/exchange-catalogue.util';
import { envelopeOf, pairStrategyOf } from './domain/pair-strategy.util';
import {
  TradingPairModalComponent,
  TradingPairModalResult,
} from './components/trading-pair-modal/trading-pair-modal.component';
import {
  LegacyMigrationModalComponent,
  LegacyMigrationResult,
} from './components/legacy-migration-modal/legacy-migration-modal.component';
import { botPairBacktestOf } from '../watchlist/utils/bot-pair-backtest.util';
import { OrderShareBarComponent } from './components/order-share-bar/order-share-bar.component';
import { SaveFailureNoticeComponent } from './components/save-failure-notice/save-failure-notice.component';
import {
  failuresAfterLoad,
  rebasedWrite,
  saveFailureOf,
  saveRequestKey,
  unsettledFailures,
  type PairWriteRequest,
  type SaveFailure,
  type SaveRequest,
} from './domain/save-failure.util';
import { sideOverviews } from './domain/side-overview.util';
import {
  dexesToLoad,
  dexLabel,
  isKnownUnexecutableMarket,
  pairMarketStatus,
  type PairMarketStatus,
  type PerpMarketCatalogue,
} from './domain/pair-market-status.util';
import {
  isKnownUnexecutable,
  pairStrategyStatus,
  type PairStrategyStatus,
} from './domain/pair-strategy-status.util';
import {
  pairValidationStatus,
  refusalConcernsOnlyProtections,
  refusalSummary,
  type PairValidationStatus,
} from './domain/pair-validation-status.util';
import { AgentExpiryNoticeComponent } from '@shared/components/agent-expiry-notice/agent-expiry-notice.component';
import {
  describePairConflict,
  exchangeEntriesOf,
  isSamePair,
  nameTakenBy,
  sendablePair,
  staleConflictOf,
  unmigratedPairsOf,
  withRecord,
} from './domain/pairs-view.util';

/** Ce que l'écran charge : le compte pour ses exchanges, la collection pour ses paires et leur version. */
export interface BotStrategiesData {
  user: AccountProfile;
  pairs: PairRecord[];
}

/** Un interrupteur, remis d'accord avec le compte après une écriture (`IonToggle` en a la forme). */
export interface ToggleElement {
  checked: boolean;
}

@Component({
  selector: 'app-bot-strategies',
  standalone: true,
  imports: [
    AgentExpiryNoticeComponent,
    RefreshableLayoutComponent,
    IonList,
    IonItem,
    IonItemSliding,
    IonItemOptions,
    IonItemOption,
    IonLabel,
    IonBadge,
    IonButton,
    IonItemGroup,
    IonItemDivider,
    IonToggle,
    IonNote,
    IonFab,
    IonFabButton,
    IonIcon,
    TitleCasePipe,
    OrderShareBarComponent,
    NoticeComponent,
    SaveFailureNoticeComponent,
  ],
  templateUrl: './bot-strategies.page.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  styleUrls: ['./bot-strategies.page.scss'],
})
export class BotStrategiesPage extends MenuBasePage {
  private readonly userService = inject(UserService);
  private readonly pairsApi = inject(PairsApiService);
  private readonly modalCtrl = inject(ModalController);
  private readonly alertCtrl = inject(AlertController);
  private readonly botService = inject(BotService);
  private readonly hlMarket = inject(HyperliquidMarketService);
  private readonly toastCtrl = inject(ToastController);
  private readonly library = inject(StrategyLibraryService);
  private readonly librarySync = inject(StrategyLibrarySyncService);

  /** Le compte, pour ses exchanges et leur interrupteur. Ses paires assemblées ne servent qu'à `unmigratedPairs`. */
  user = signal<AccountProfile | null>(null);

  /**
   * Les paires de la collection, avec leur `id` et leur version (étape 5a) : ce sont elles que l'écran montre et
   * écrit, une par une. `/auth/me` les rend aussi, assemblées dans `tradingSettings`, mais sans version — en
   * écrire une depuis là écraserait ce qu'un autre appareil vient de faire.
   */
  readonly records = signal<PairRecord[]>([]);

  fetchFn = () => forkJoin({ user: this.userService.getMe(), pairs: this.pairsApi.list() });

  botEntries = computed(() => exchangeEntriesOf(this.user(), this.records()));

  /**
   * Les paires d'un compte que la migration n'a pas encore passé : le bot les exécute, mais le compte refuse
   * toute écriture de paire tant qu'il en reste (`PAIRS_NOT_MIGRATED`). L'écran les nomme au lieu de les taire.
   *
   * Fixé à chaque chargement, jamais recalculé depuis `records` : une écriture fait bouger `records`, pas la
   * copie de `/auth/me`. Calculé en `computed`, il nommait « non migrée » une paire tout juste supprimée ici
   * (vu dans le navigateur le 2026-12-01 : « The bot runs hyperliquid/xyz:BRENTOIL » après sa suppression) —
   * un diagnostic faux, sur l'écran qui arme le bot.
   *
   * ⚠️ Les deux lectures partent ensemble mais ne sont pas atomiques : une paire supprimée sur un autre appareil
   * entre `/auth/me` et `GET /pairs` serait nommée une fois, jusqu'au chargement suivant. Fenêtre de quelques
   * millisecondes, sans effet sur ce qui s'écrit : le refus `PAIRS_NOT_MIGRATED` du compte fait autorité. L'avis
   * disparaît avec le repli du serveur, une fois la migration passée en production.
   */
  readonly unmigratedPairs = signal<string[]>([]);

  /**
   * Les paires (par `id`) et les exchanges (par `exchange:<clé>`) dont une écriture est en vol. Leur interrupteur
   * est grisé jusqu'à la réponse : un second geste partirait sur une version déjà dépassée.
   */
  readonly pending = signal<ReadonlySet<string>>(new Set());

  /**
   * Les enregistrements qui n'ont pas abouti, par sorte de demande (`saveRequestKey`). Chacun reste jusqu'à
   * ce que le compte en prenne une de la même sorte, ou soit dans l'état demandé.
   */
  readonly saveFailures = signal<ReadonlyMap<string, SaveFailure>>(new Map());

  /** Les paires qui n'ont pas pu s'ajouter : sans carte, elles se disent en haut de la page. */
  readonly addFailures = computed(() =>
    [...this.saveFailures().values()].filter((failure) => failure.request.kind === 'new-pair'),
  );

  /** Les autres, par `id` de paire : ils se disent sur sa carte. */
  readonly pairFailures = computed(() => {
    const byPair = new Map<string, SaveFailure[]>();
    for (const failure of this.saveFailures().values()) {
      const { request } = failure;
      if (request.kind === 'new-pair' || request.kind === 'exchange') continue;
      byPair.set(request.record.id, [...(byPair.get(request.record.id) ?? []), failure]);
    }
    return byPair;
  });

  readonly saveRequestKey = saveRequestKey;

  readonly exitBehaviorLabels = this.botService.exitBehaviorLabels;
  readonly sideOverviews = sideOverviews;
  readonly refusalSummary = refusalSummary;
  readonly provenanceLine = provenanceLine;

  /**
   * Un passage de synchronisation de la bibliothèque a abouti **après** la dernière lecture des
   * paires (étape 5c2). Tant que ce n'est pas le cas, un document absent d'ici n'est pas annoncé
   * « no longer in your library » : un autre appareil a pu le créer et y lier la paire depuis.
   */
  readonly libraryVerified = signal(false);

  /** Où en est chaque paire par rapport à la bibliothèque, par `id`. */
  private readonly provenanceStatuses = computed(() => {
    const library = this.library.library();
    const verified = this.libraryVerified();
    return new Map(
      this.records().map((record) => [record.id, pairProvenanceStatus(record, library, verified)]),
    );
  });

  constructor() {
    super();
    addIcons({
      addOutline,
      alertCircleOutline,
      pencilOutline,
      trashOutline,
      optionsOutline,
      statsChartOutline,
      libraryOutline,
    });

    this.botService.getExchangeFormMetadata().subscribe();
  }

  onLoaded(data: BotStrategiesData): void {
    this.user.set(data.user);
    this.records.set(data.pairs);
    this.unmigratedPairs.set(unmigratedPairsOf(data.user, data.pairs));
    this.saveFailures.update((failures) => failuresAfterLoad(failures, data.user, data.pairs));
    void this.checkLibrary();
  }

  /**
   * La bibliothèque relue du compte **après** les paires (étape 5c2) : c'est ce qui permet de dire
   * qu'une version plus récente existe, ou qu'un document est parti. Rien n'attend ce passage : la
   * ligne de provenance s'affine quand il aboutit, et dit « library not synced » s'il échoue.
   */
  private async checkLibrary(): Promise<void> {
    this.libraryVerified.set(false);
    try {
      await this.library.load();
    } catch {
      // Le stockage local illisible : la synchronisation le dira à son tour, et rien n'est vérifié.
      return;
    }
    await this.librarySync.sync();
    this.libraryVerified.set(this.librarySync.phase().kind === 'synced');
  }

  provenanceStatus(pair: PairRecord): PairProvenanceStatus {
    return this.provenanceStatuses().get(pair.id) ?? { kind: 'none' };
  }

  isPending(key: string): boolean {
    return this.pending().has(key);
  }

  isSending(failure: SaveFailure): boolean {
    return this.isPending(pendingKeyOf(failure.request));
  }

  // ------------------------------------------------------------------ //
  //  Executability
  // ------------------------------------------------------------------ //

  /**
   * Le bot exécutera-t-il cette paire, et peut-on encore le savoir ?
   *
   * Le catalogue est déjà chargé par le constructeur — il sert aux libellés
   * d'`exitBehavior` — donc l'autorité était à portée de main, elle n'était
   * simplement pas consultée. Tant qu'il n'est pas arrivé, `null` fait rendre
   * `unverified` et la liste ne signale rien : une coupure du bot ne doit pas
   * allumer toutes les paires en rouge.
   *
   * Un exchange absent du catalogue reçoit `[]`, pas `null` : la liste
   * `exchanges` servie par le bot est dérivée du même enregistrement, donc un
   * exchange qui n'y figure pas est un exchange pour lequel il ne propose
   * rien. C'est une réponse, pas une ignorance.
   */
  strategyStatus(exchangeKey: string, pair: TradingPair): PairStrategyStatus {
    const catalogue = this.botService.strategiesByExchange();
    return pairStrategyStatus(pair.strategy, catalogue ? (catalogue[exchangeKey] ?? []) : null);
  }

  /**
   * `true` quand ce build est certain que le bot laisse cette paire de côté,
   * **quelle qu'en soit la raison** — marché éteint ou stratégie inconnue.
   */
  notRunnable(exchangeKey: string, pair: TradingPair): boolean {
    return (
      // Certain sans le bot : la forme d'avant 0.36.0 est refusée telle quelle.
      this.isLegacy(pair) ||
      isKnownUnexecutableMarket(this.marketStatus(pair)) ||
      isKnownUnexecutable(this.strategyStatus(exchangeKey, pair)) ||
      this.validationStatus(exchangeKey, pair).kind === 'refused'
    );
  }

  // ------------------------------------------------------------------ //
  //  The bot's verdict on each saved strategy
  // ------------------------------------------------------------------ //

  /**
   * Les stratégies à faire juger, une par paire qui en porte une.
   *
   * L'`equal` compare les stratégies elles-mêmes : basculer l'interrupteur d'une paire recalcule `botEntries` sans
   * rien changer à ce que le bot jugerait, et ne doit pas relancer une validation par paire à chaque clic. Une
   * stratégie réenregistrée, elle, change — et se fait juger de nouveau.
   */
  private readonly validationRequests = computed(
    () =>
      this.botEntries().flatMap((entry) =>
        entry.value.pairs.flatMap((pair) =>
          pair.strategy ? [{ key: pairKey(entry.key, pair), strategy: pair.strategy }] : [],
        ),
      ),
    { equal: (a, b) => JSON.stringify(a) === JSON.stringify(b) },
  );

  /**
   * Le verdict du bot sur chaque stratégie enregistrée (`POST /exchanges/strategies/validate`, la fonction même que
   * son moteur applique avant de trader une paire). Voir `pair-validation-status.util.ts`.
   *
   * Lecture seule, donc un `resource()`. Un appel en échec rend `null` pour **sa** paire, sans faire tomber les
   * autres : un verdict manquant ne signale rien.
   */
  private readonly validations = resource({
    params: computed(
      () => {
        const requests = this.validationRequests();
        return requests.length ? { requests } : undefined;
      },
      { equal: (a, b) => a?.requests === b?.requests },
    ),
    loader: async ({ params }) =>
      new Map(
        await Promise.all(
          params.requests.map(async ({ key, strategy }) => {
            try {
              return [
                key,
                await firstValueFrom(this.botService.validateStrategy(strategy)),
              ] as const;
            } catch {
              return [key, null] as const;
            }
          }),
        ),
      ),
  });

  /** Le bot accepte-t-il la stratégie enregistrée sur cette paire, et le sait-on ? */
  validationStatus(exchangeKey: string, pair: TradingPair): PairValidationStatus {
    return pairValidationStatus(this.validations.value()?.get(pairKey(exchangeKey, pair)) ?? null);
  }

  /**
   * Ce que le bot refuse dans la stratégie de la paire, ou `null` s'il ne la refuse pas ou si le blocage est ailleurs :
   * sans marché, ou avec une stratégie que le bot n'offre plus, il n'y a rien à corriger dans la copie.
   *
   * Tout refus se corrige dans le builder, sur la copie de la paire : règles, latents et protections y sont depuis
   * l'étape 4d, et le bot ne juge pas les réglages, seuls restés dans la fiche de la paire.
   */
  refusedPart(exchangeKey: string, pair: TradingPair): 'protections' | 'strategy' | null {
    if (
      isKnownUnexecutableMarket(this.marketStatus(pair)) ||
      isKnownUnexecutable(this.strategyStatus(exchangeKey, pair))
    ) {
      return null;
    }
    const verdict = this.validationStatus(exchangeKey, pair);
    if (verdict.kind !== 'refused') return null;
    return refusalConcernsOnlyProtections(verdict.issues) ? 'protections' : 'strategy';
  }

  // ------------------------------------------------------------------ //
  //  Market liveness
  // ------------------------------------------------------------------ //

  /**
   * Les dex à interroger pour juger les paires configurées, dédoublonnés.
   *
   * L'`equal` explicite n'est pas décoratif : `botEntries` se recalcule à
   * chaque basculement de toggle, et sans lui chaque clic relancerait le
   * chargement des univers — donc des requêtes vers Hyperliquid pour une
   * réponse identique.
   */
  private readonly requiredDexes = computed(
    () => dexesToLoad(this.botEntries().flatMap((entry) => entry.value.pairs.map((p) => p.name))),
    { equal: (a, b) => a.length === b.length && a.every((dex, i) => dex === b[i]) },
  );

  /**
   * ⚠️ Lecture seule, donc un `resource()` est le bon outil ici — l'interdit
   * de `docs/angular.md` ne vise que les **ordres**, qu'une annulation en vol
   * laisserait dans un état inconnu.
   *
   * Des `params` à `undefined` tant qu'aucune paire n'est configurée : sans
   * ça, un compte vide déclencherait quand même un appel `perpDexs`.
   */
  private readonly marketMeta = resource({
    params: computed(
      () => {
        const dexes = this.requiredDexes();
        return dexes.length ? { dexes } : undefined;
      },
      { equal: (a, b) => a?.dexes === b?.dexes },
    ),
    loader: async ({ params }) => {
      const dexes = await firstValueFrom(this.hlMarket.getPerpDexs());
      const universes = await Promise.all(
        params.dexes.map(
          async (dex) =>
            [dex, (await firstValueFrom(this.hlMarket.getPerpMeta(dex))).universe] as const,
        ),
      );

      return { dexes, universeByDex: new Map(universes) };
    },
  });

  /** Les marchés lus, ou `null` : pas encore, ou illisibles. `value()` lève sur un échec, et la page avec. */
  private readonly markets = computed(() =>
    this.marketMeta.hasValue() ? this.marketMeta.value() : null,
  );

  /**
   * Le catalogue sous la forme qu'attend le domaine. Tant que la réponse n'est
   * pas là, `dexNames: null` fait rendre `unverified` et rien n'est signalé —
   * même règle que le statut de stratégie : une coupure réseau ne doit pas
   * allumer toutes les paires en rouge.
   */
  private readonly marketCatalogue = computed<PerpMarketCatalogue>(() => {
    const meta = this.markets();

    return {
      dexNames: meta ? meta.dexes.flatMap((dex) => (dex ? [dex.name] : [])) : null,
      universeByDex: meta?.universeByDex ?? new Map(),
    };
  });

  /** Le marché de cette paire existe-t-il encore, et peut-on encore le savoir ? */
  marketStatus(pair: TradingPair): PairMarketStatus {
    return pairMarketStatus(pair.name, this.marketCatalogue());
  }

  /**
   * Le nom lisible du dex de cette paire (« Ventuals »), ou `null` quand on ne
   * l'a pas — le libellé reste alors générique au lieu d'inventer un nom.
   */
  marketDexLabel(pair: TradingPair): string | null {
    return dexLabel(hlPerpDexOf(pair.name) ?? '', this.markets()?.dexes ?? null);
  }

  /**
   * Ouvre ce qui se corrige : la copie de la paire dans le builder quand le bot
   * refuse son contenu (`refusedPart`), sinon son formulaire, sans rien décider
   * à sa place : le sélecteur y est vide et l'enregistrement bloqué tant
   * qu'aucune stratégie n'est choisie. Désactiver la paire d'office serait à la
   * fois intrusif et inutile — une paire que le bot ignore ne fait déjà rien.
   */
  fixPair(exchangeKey: string, pair: PairRecord, event: Event): void {
    event.stopPropagation();
    // Une paire de l'ancienne forme se migre d'abord : ses autres refus
    // éventuels se liront sur la forme que le bot sait lire.
    if (this.isLegacy(pair)) {
      void this.openMigration(exchangeKey, pair);
      return;
    }
    void (this.refusedPart(exchangeKey, pair)
      ? this.openPairStrategy(exchangeKey, pair)
      : this.openEditModal(exchangeKey, pair));
  }

  // ------------------------------------------------------------------ //
  //  Modal helpers
  // ------------------------------------------------------------------ //

  async openAddModal(): Promise<void> {
    const modal = await this.modalCtrl.create({
      component: TradingPairModalComponent,
      componentProps: {
        exchanges: () => this.botEntries(),
      },
    });
    await modal.present();

    const { data, role } = await modal.onDidDismiss<TradingPairModalResult>();
    if (role === 'confirm' && data) await this.applyAdd(data);
  }

  async openEditModal(exchangeKey: string, pair: PairRecord): Promise<void> {
    // La modale ne sait reconduire latents et protections que côté par côté :
    // ouverte sur l'ancienne forme, elle les perdrait. Migrer d'abord.
    if (this.isLegacy(pair)) return this.openMigration(exchangeKey, pair);

    const modal = await this.modalCtrl.create({
      component: TradingPairModalComponent,
      componentProps: {
        exchanges: () => this.botEntries(),
        editPair: () => pair,
        editExchangeKey: () => exchangeKey,
      },
    });
    await modal.present();

    const { data, role } = await modal.onDidDismiss<TradingPairModalResult>();
    if (role === 'confirm' && data) await this.applyEdit(data, pair);
  }

  // ------------------------------------------------------------------ //
  //  Writing the pairs, one at a time (step 5a)
  // ------------------------------------------------------------------ //
  //
  // Chaque geste fait **une** requête, et l'écran ne change qu'à la réponse du compte. Avant, tout
  // `tradingSettings` repartait d'un bloc une seconde après le dernier geste, depuis la copie chargée :
  // un appareil effaçait sans un mot ce qu'un autre venait de régler, et l'écran montrait un état que
  // le compte n'avait pas encore. Une écriture porte la version lue ; le compte refuse une écriture
  // périmée en rendant ce qu'il range, et l'écran montre le conflit au lieu d'écraser.

  private async applyAdd({ exchangeKey, pair }: TradingPairModalResult): Promise<void> {
    const request: SaveRequest = { kind: 'new-pair', exchange: exchangeKey, pair };
    const key = pendingKeyOf(request);
    this.setPending(key, true);
    try {
      const created = await firstValueFrom(this.pairsApi.create(exchangeKey, sendablePair(pair)));
      this.records.update((records) => [...records, created]);
      this.clearSaveFailure(request);
    } catch (error) {
      const taken = nameTakenBy(error);
      // La liste ne la montrait pas : ajoutée ailleurs, ou par notre propre envoi, dont la réponse s'est
      // perdue. Dans ce second cas, il n'y a plus d'échec à dire.
      if (taken && !this.records().some((record) => record.id === taken.id)) {
        this.records.update((records) => [...records, taken]);
      }
      if (taken && isSamePair(taken, pair)) this.clearSaveFailure(request);
      else this.showSaveFailure(saveFailureOf(request, error));
    } finally {
      this.setPending(key, false);
    }
  }

  private async applyEdit(
    { exchangeKey, pair }: TradingPairModalResult,
    record: PairRecord,
  ): Promise<void> {
    // Le compte range une paire sous son exchange et n'en écrit pas le déplacement. Le dire ici
    // plutôt que d'envoyer une écriture vouée au refus.
    if (exchangeKey !== record.exchange) {
      this.showSaveFailure({
        request: { kind: 'content', record, pair },
        reason:
          `A pair cannot move from ${record.exchange} to ${exchangeKey}: ` +
          `remove it, then add it on ${exchangeKey}.`,
        unsure: false,
        retryable: false,
      });
      return;
    }
    await this.writePair({ kind: 'content', record, pair });
  }

  /**
   * « Try again » : renvoie ce qui n'a pas abouti, sans rouvrir l'éditeur. Sans risque de doublon : une
   * paire s'écrit à une version, et un nom ne se prend qu'une fois.
   */
  async retrySave({ request }: SaveFailure): Promise<void> {
    if (this.isPending(pendingKeyOf(request))) return;
    switch (request.kind) {
      case 'new-pair':
        return this.applyAdd({ exchangeKey: request.exchange, pair: request.pair });
      case 'exchange':
        return this.onExchangeToggle(request.exchange, request.enabled);
      case 'removal':
        return this.removePair(request.record);
      default: {
        const shown = this.records().find((record) => record.id === request.record.id);
        return this.writePair(shown ? rebasedWrite(request, shown) : request);
      }
    }
  }

  /**
   * Écrit `pair` à la place de `record`, à la version de `record`.
   *
   * La version est celle **lue**, jamais la plus récente de la liste : une modale ouverte avant qu'un autre geste
   * aboutisse porte un contenu antérieur, et l'écrire sur la version suivante effacerait ce geste sans un mot. Le
   * compte refuse alors, et le choix revient à l'utilisateur.
   */
  private async writePair(request: PairWriteRequest): Promise<void> {
    const { record, pair } = request;
    this.setPending(record.id, true);
    try {
      const saved = await firstValueFrom(
        this.pairsApi.replace(record.id, sendablePair(pair), record.version),
      );
      this.records.update((records) => withRecord(records, saved));
      this.clearSaveFailure(request);
    } catch (error) {
      const current = staleConflictOf(error);
      if (current === undefined) {
        this.showSaveFailure(saveFailureOf(request, error));
      } else if (current !== null && isSamePair(current, pair)) {
        // Notre propre écriture : elle était passée, seule sa réponse s'est perdue. Rien à trancher.
        this.records.update((records) => withRecord(records, current));
        this.clearSaveFailure(request);
      } else {
        this.clearSaveFailure(request);
        await this.resolveConflict(request, current);
      }
    } finally {
      this.setPending(record.id, false);
    }
  }

  /**
   * Un refus pour version périmée : montrer ce qui diffère, puis garder la sienne (la réécrire sur la version
   * actuelle) ou prendre celle du compte. Rien n'est réécrit sans ce choix.
   */
  private async resolveConflict(
    { kind, record, pair: mine }: PairWriteRequest,
    current: PairRecord | null,
  ): Promise<void> {
    const deleted = current === null;
    const alert = await this.alertCtrl.create({
      header: deleted
        ? `${record.name} is no longer on the account`
        : `${record.name} changed on the account`,
      message: describePairConflict(mine, current).join(' '),
      buttons: [
        { text: deleted ? 'Discard mine' : 'Keep theirs', role: 'cancel' },
        { text: deleted ? 'Add it again' : 'Keep mine', role: 'confirm' },
      ],
    });
    await alert.present();
    const { role } = await alert.onDidDismiss();

    if (current === null) {
      this.records.update((records) => records.filter((r) => r.id !== record.id));
      if (role === 'confirm') await this.applyAdd({ exchangeKey: record.exchange, pair: mine });
      return;
    }

    this.records.update((records) => withRecord(records, current));
    if (role === 'confirm') await this.writePair({ kind, record: current, pair: mine });
  }

  /**
   * Retire une paire du compte, après confirmation. La suppression est réelle (décidé le 2026-12-01) : une paire
   * activée cesse d'être exécutée au passage suivant du bot.
   */
  async deletePair(record: PairRecord): Promise<void> {
    const alert = await this.alertCtrl.create({
      header: `Remove ${record.name}?`,
      message:
        `${record.name} and its strategy copy leave the account` +
        (record.enabled ? ', and the bot stops running the pair from its next pass' : '') +
        '. This cannot be undone.',
      buttons: [
        { text: 'Cancel', role: 'cancel' },
        { text: 'Remove', role: 'destructive' },
      ],
    });
    await alert.present();
    const { role } = await alert.onDidDismiss();
    if (role === 'destructive') await this.removePair(record);
  }

  private async removePair(record: PairRecord): Promise<void> {
    const request: SaveRequest = { kind: 'removal', record };
    this.setPending(record.id, true);
    try {
      await firstValueFrom(this.pairsApi.remove(record.id, record.version));
      this.records.update((records) => records.filter((r) => r.id !== record.id));
      this.clearSaveFailure(request);
    } catch (error) {
      const current = staleConflictOf(error);
      if (current === undefined) {
        this.showSaveFailure(saveFailureOf(request, error));
        return;
      }
      this.clearSaveFailure(request);
      if (current === null) {
        this.records.update((records) => records.filter((r) => r.id !== record.id));
        await this.toast(`${record.name} was already removed from the account.`, 'medium');
      } else {
        await this.confirmRemovalOfChanged(record, current);
      }
    } finally {
      this.setPending(record.id, false);
    }
  }

  /** La paire a changé depuis qu'on l'a lue : dire en quoi, et ne la retirer que sur un second « oui ». */
  private async confirmRemovalOfChanged(record: PairRecord, current: PairRecord): Promise<void> {
    this.records.update((records) => withRecord(records, current));
    const alert = await this.alertCtrl.create({
      header: `${record.name} changed on the account`,
      message: `${describePairConflict(record, current).join(' ')} Remove it anyway?`,
      buttons: [
        { text: 'Keep it', role: 'cancel' },
        { text: 'Remove', role: 'destructive' },
      ],
    });
    await alert.present();
    const { role } = await alert.onDidDismiss();
    if (role === 'destructive') await this.removePair(current);
  }

  async onPairToggle(record: PairRecord, enabled: boolean, toggle?: ToggleElement): Promise<void> {
    await this.writePair({ kind: 'switch', record, pair: { ...record, enabled } });
    this.syncToggle(toggle, this.records().find((r) => r.id === record.id)?.enabled === true);
  }

  async onExchangeToggle(
    exchangeKey: string,
    enabled: boolean,
    toggle?: ToggleElement,
  ): Promise<void> {
    const request: SaveRequest = { kind: 'exchange', exchange: exchangeKey, enabled };
    const key = pendingKeyOf(request);
    this.setPending(key, true);
    try {
      const state = await firstValueFrom(this.pairsApi.setExchangeEnabled(exchangeKey, enabled));
      this.user.update((user) => {
        const exchange = user?.tradingSettings?.[exchangeKey];
        if (!user || !exchange) return user;
        return {
          ...user,
          tradingSettings: {
            ...user.tradingSettings,
            [exchangeKey]: { ...exchange, enabled: state.enabled },
          },
        };
      });
      this.clearSaveFailure(request);
    } catch (error) {
      this.showSaveFailure(saveFailureOf(request, error));
    } finally {
      this.setPending(key, false);
      this.syncToggle(toggle, this.user()?.tradingSettings?.[exchangeKey]?.enabled === true);
    }
  }

  /**
   * Remet un interrupteur sur ce que le compte tient. Le toucher l'a déjà basculé à l'écran ; si l'écriture
   * échoue, la valeur liée (`[checked]`) n'a pas changé, Angular ne réécrit rien, et l'interrupteur resterait sur
   * un état que le compte n'a pas — la défaillance muette que l'étape 5a retire.
   */
  private syncToggle(toggle: ToggleElement | undefined, checked: boolean): void {
    if (toggle && toggle.checked !== checked) toggle.checked = checked;
  }

  private setPending(key: string, pending: boolean): void {
    this.pending.update((current) => {
      const next = new Set(current);
      if (pending) next.add(key);
      else next.delete(key);
      return next;
    });
  }

  // ------------------------------------------------------------------ //
  //  Strategy of a pair
  // ------------------------------------------------------------------ //

  /**
   * Ouvre le builder sur la copie de stratégie de la paire, et l'enregistre au compte au retour
   * (étape 4d) : régler un stop ou un latent reste un seul geste, comme du temps de la modale
   * Protective, qu'il remplace. Le builder juge la stratégie réelle de la paire avec le bot avant
   * de la rendre (`pairCopy`), et rien n'entre dans la bibliothèque.
   *
   * Une paire sans stratégie, ou dont le catalogue ne sert pas (ou pas encore) la stratégie, passe
   * par la modale de paire : c'est elle qui le dit et fait choisir. Les branches de règles viennent
   * du catalogue, jamais de la paire — une stratégie codée n'en a aucune.
   */
  async openPairStrategy(exchangeKey: string, pair: PairRecord): Promise<void> {
    if (this.isLegacy(pair)) return this.openMigration(exchangeKey, pair);

    const meta = resolveStrategyMeta(
      exchangeCatalogue(this.botService.strategiesByExchange(), exchangeKey),
      pair.strategy?.shortname,
    );
    if (!pair.strategy || !meta) return this.openEditModal(exchangeKey, pair);

    const branches = ruleBranchesOf(meta.parameters);
    const usesRules = branches.length > 0;
    const copy = toStrategyDocument(pair.strategy, generateStrategyId());
    const envelope = envelopeOf(pair.strategy);

    const modal = await this.modalCtrl.create({
      component: StrategyBuilderModalComponent,
      componentProps: {
        // Une stratégie codée ne montre ni n'emporte de signaux (`SIGNALS_ON_CODED_STRATEGY`).
        initialDocument: () =>
          usesRules ? copy : { ...copy, block: withBlockRules(copy.block, {}) },
        branches: () => branches,
        pairCopy: () => ({ pairName: pair.name, envelope }),
      },
      breakpoints: [0, 1],
      initialBreakpoint: 1,
    });
    await modal.present();

    const { data, role } = await modal.onDidDismiss<StrategyDocument>();
    if (role !== 'confirm' || !data) return;

    await this.applyEdit(
      { exchangeKey, pair: { ...pair, strategy: pairStrategyOf(envelope, data.block, usesRules) } },
      pair,
    );
  }

  // ------------------------------------------------------------------ //
  //  The library (step 5c2)
  // ------------------------------------------------------------------ //

  /**
   * Applique à la paire la version de la bibliothèque plus récente que celle qu'elle nomme : ce qui
   * change côté par côté, puis le verdict du bot, puis l'écriture **à la version lue** de la paire.
   * Jamais sans ce geste : la bibliothèque accepte les brouillons, et la paire est peut-être activée.
   *
   * Le bloc vient entier, latents et protections compris, comme quand la modale prend un document
   * de la bibliothèque : garder ceux de la paire sous d'autres règles ferait un mélange que rien
   * n'a backtesté.
   */
  async applyLibraryVersion(record: PairRecord, event: Event): Promise<void> {
    event.stopPropagation();
    const status = this.provenanceStatus(record);
    if (status.kind !== 'newer' || !record.strategy || this.isPending(record.id)) return;

    const next = appliedStrategy(record.strategy, status.document.block);
    const changes = describeStrategyChange(
      record.strategy,
      next,
      (value) => this.exitBehaviorLabels()[value] || value,
    );
    const alert = await this.alertCtrl.create({
      header: `Apply “${status.document.name}” v${status.version}?`,
      message: [
        ...(changes.length > 0
          ? changes
          : [
              `Its rules, latent entries and protections stay as they are: only the link moves to v${status.version}.`,
            ]),
        ...(record.enabled
          ? [`${record.name} is enabled: the bot runs this version from its next pass.`]
          : []),
      ].join('\n'),
      cssClass: 'alert--lines',
      buttons: [
        { text: 'Cancel', role: 'cancel' },
        { text: 'Apply', role: 'confirm' },
      ],
    });
    await alert.present();
    const { role } = await alert.onDidDismiss();
    if (role !== 'confirm') return;

    this.setPending(record.id, true);
    let accepted = false;
    try {
      accepted = await this.botAccepts(record.name, next);
    } finally {
      this.setPending(record.id, false);
    }
    if (!accepted) return;

    await this.writePair({
      kind: 'content',
      record,
      pair: {
        ...record,
        strategy: next,
        provenance: {
          strategyId: status.provenance.strategyId,
          version: status.version,
          name: status.document.name,
        },
      },
    });
  }

  /**
   * Le verdict du bot avant d'écrire une stratégie. Un refus arrête et dit pourquoi. Un bot
   * injoignable laisse passer en le disant, comme la modale de paire : une paire mal formée sera
   * refusée à l'exécution, alors qu'un blocage interdirait tout réglage dès que le bot tousse.
   */
  private async botAccepts(pairName: string, strategy: IExchangeStrategy): Promise<boolean> {
    try {
      const result = await firstValueFrom(this.botService.validateStrategy(strategy));
      if (result.valid) return true;
      const alert = await this.alertCtrl.create({
        header: 'The bot refuses this version',
        message: `${refusalSummary(result.issues)} ${pairName} is unchanged.`,
        buttons: ['OK'],
      });
      await alert.present();
      await alert.onDidDismiss();
      return false;
    } catch {
      await this.toast(
        'The bot could not be reached to validate this version: it is applied without its verdict.',
        'warning',
      );
      return true;
    }
  }

  /**
   * Range la copie de stratégie de la paire dans la bibliothèque, puis y lie la paire. Le lien ne
   * nomme qu'une version que le compte range : si le passage de synchronisation n'aboutit pas, le
   * document reste sur cet appareil, la paire sans lien, et c'est dit.
   *
   * Une stratégie codée n'y va pas : un document de la bibliothèque est fait de règles, et la
   * modale retire la provenance d'une paire à stratégie codée.
   */
  async saveToLibrary(exchangeKey: string, record: PairRecord): Promise<void> {
    if (this.isLegacy(record)) return this.openMigration(exchangeKey, record);
    const strategy = record.strategy;
    if (!strategy) {
      await this.toast(`${record.name} has no strategy to save.`, 'medium');
      return;
    }
    const meta = resolveStrategyMeta(
      exchangeCatalogue(this.botService.strategiesByExchange(), exchangeKey),
      strategy.shortname,
    );
    if (!meta) {
      await this.toast(
        `The bot does not say whether “${strategy.name}” is made of rules: nothing was saved.`,
        'medium',
      );
      return;
    }
    if (ruleBranchesOf(meta.parameters).length === 0) {
      await this.toast(
        `“${strategy.name}” is coded in the bot: the library holds rule strategies only.`,
        'medium',
      );
      return;
    }

    const name = await this.askLibraryName(`${record.name} rules`);
    if (!name) return;

    let document: StrategyDocument;
    try {
      document = await this.library.create(name, blockOf(strategy));
    } catch (error) {
      await this.toast(`Not saved — ${error instanceof Error ? error.message : error}`, 'danger');
      return;
    }

    await this.librarySync.sync();
    const provenance = linkableProvenance(this.library.entryOf(document.id));
    if (!provenance) {
      const reason = this.librarySync.problems().get(document.id);
      await this.toast(
        `“${name}” is in your library on this device, not on your account yet` +
          (reason ? ` (${reason})` : '') +
          `: ${record.name} is not linked to it.`,
        'warning',
      );
      return;
    }
    await this.writePair({ kind: 'content', record, pair: { ...record, provenance } });
  }

  private async askLibraryName(suggested: string): Promise<string | null> {
    const alert = await this.alertCtrl.create({
      header: 'Save to library',
      message:
        'The strategy of this pair becomes a library document, and the pair is linked to it.',
      inputs: [
        {
          name: 'name',
          type: 'text',
          value: suggested,
          attributes: { maxlength: MAX_STRATEGY_NAME_LENGTH },
        },
      ],
      buttons: [
        { text: 'Cancel', role: 'cancel' },
        { text: 'Save', role: 'confirm' },
      ],
    });
    await alert.present();
    const { data, role } = await alert.onDidDismiss<{ values?: { name?: string } }>();
    const name = data?.values?.name?.trim() ?? '';
    return role === 'confirm' && name.length > 0 ? name : null;
  }

  // ------------------------------------------------------------------ //
  //  Backtest
  // ------------------------------------------------------------------ //

  /**
   * Ouvre le chart de la paire, à l'intervalle où le bot la fait passer, avec le backtest de **ce
   * qu'il exécute** — latents et protections compris, ce que la bibliothèque ne porte pas.
   *
   * Une paire qui ne le permet pas (forme ancienne, stratégie codée en dur ou qui ne fait que
   * protéger) le dit ici, au toucher : un chart ouvert sans backtest se lirait comme « aucun
   * trade sur la fenêtre ». Le chart relit la paire dans le compte, et refuse à son tour ce qui
   * aurait changé entre-temps.
   */
  async openBacktest(exchangeKey: string, pair: TradingPair): Promise<void> {
    const resolution = botPairBacktestOf(exchangeKey, pair);
    if (resolution.kind === 'refused') {
      const toast = await this.toastCtrl.create({
        message: `Not backtested — ${resolution.reason}`,
        color: 'warning',
        duration: 6000,
      });
      await toast.present();
      return;
    }

    await this.router.navigate(['/secure/watchlist/detail', pair.name], {
      queryParams: { interval: resolution.backtest.interval, botPair: exchangeKey },
      state: { backHref: '/secure/bot-strategies' },
    });
  }

  // ------------------------------------------------------------------ //
  //  The pre-0.36.0 shape
  // ------------------------------------------------------------------ //

  /** La paire est-elle encore écrite dans la forme d'avant 0.36.0 ? Le bot la refuse. */
  isLegacy(pair: TradingPair): boolean {
    return isLegacyPair(pair);
  }

  /**
   * Montre ce que la migration changerait, et ne l'écrit qu'une fois acceptée, par l'écriture de
   * la paire. Voir `LegacyMigrationModalComponent`.
   */
  async openMigration(exchangeKey: string, pair: PairRecord): Promise<void> {
    const modal = await this.modalCtrl.create({
      component: LegacyMigrationModalComponent,
      componentProps: { pair: () => pair },
      breakpoints: [0, 1],
      initialBreakpoint: 1,
    });
    await modal.present();

    const { data, role } = await modal.onDidDismiss<LegacyMigrationResult>();
    if (role === 'confirm' && data) await this.applyEdit({ exchangeKey, pair: data.pair }, pair);
  }

  // ------------------------------------------------------------------ //
  //  Private helpers
  // ------------------------------------------------------------------ //

  /**
   * Un enregistrement qui n'a pas abouti, gardé à l'écran (`save-failure.util.ts`). ⚠️ Un **401** ne l'atteint
   * pas : l'intercepteur déconnecte et redirige avant (`auth.interceptor.ts`).
   */
  private showSaveFailure(failure: SaveFailure): void {
    this.saveFailures.update((failures) =>
      new Map(failures).set(saveRequestKey(failure.request), failure),
    );
  }

  /** La demande a abouti : son échec s'efface, avec ceux que le nouvel état du compte dément. */
  private clearSaveFailure(request: SaveRequest): void {
    this.saveFailures.update((failures) => {
      const next = new Map(failures);
      next.delete(saveRequestKey(request));
      return unsettledFailures(next, this.user(), this.records());
    });
  }

  private async toast(message: string, color: 'danger' | 'medium' | 'warning'): Promise<void> {
    const toast = await this.toastCtrl.create({ message, color, duration: 5000 });
    await toast.present();
  }
}

/** Une seule écriture à la fois par paire, quelle qu'elle soit : une seconde partirait sur une version dépassée. */
function pendingKeyOf(request: SaveRequest): string {
  return request.kind === 'new-pair' || request.kind === 'exchange'
    ? saveRequestKey(request)
    : request.record.id;
}

/** La clé d'une paire dans les verdicts : l'exchange et le nom, comme le `track` de la liste. */
function pairKey(exchangeKey: string, pair: TradingPair): string {
  return `${exchangeKey}|${pair.name}`;
}
