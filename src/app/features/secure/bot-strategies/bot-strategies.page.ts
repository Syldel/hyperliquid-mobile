import { TitleCasePipe, UpperCasePipe } from '@angular/common';
import { Component, computed, inject, resource, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import type { HttpErrorResponse } from '@angular/common/http';
import {
  IonBadge,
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
  IonToggle,
  ModalController,
  ToastController,
} from '@ionic/angular/standalone';
import { TradingPair } from '@models/user.interface';
import { BotService } from '@services/bot.service';
import { HyperliquidMarketService } from '@services/hyperliquid-market.service';
import { UserService } from '@services/user.service';
import { MenuBasePage } from '@shared/components/base-page/menu-base-page';
import { extractErrorMessage } from '@utils/hl-error.utils';
import { RefreshableLayoutComponent } from '@shared/components/refreshable-layout/refreshable-layout.component';
import { hlPerpDexOf } from '@syldel/hl-shared-types';
import {
  ExternalUser,
  IExchange,
  isLegacyPair,
  ProtectiveOrderEntry,
  StrategySideKey,
} from '@syldel/trading-shared-types';
import { addIcons } from 'ionicons';
import {
  addOutline,
  alertCircleOutline,
  optionsOutline,
  pencilOutline,
  statsChartOutline,
  swapHorizontalOutline,
  trashOutline,
  trendingDownOutline,
  trendingUpOutline,
} from 'ionicons/icons';
import { EMPTY, catchError, debounceTime, firstValueFrom, Subject, switchMap } from 'rxjs';
import { StrategyBuilderModalComponent } from '../strategies/components/strategy-builder-modal/strategy-builder-modal.component';
import {
  ruleBranchesOf,
  toStrategyDocument,
  withBlockRules,
  type StrategyDocument,
} from '../strategies/models/strategy-document.model';
import { generateStrategyId } from '../strategies/services/strategy-library.service';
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
import {
  protectionSummary,
  SIDE_KEYS,
  SIDE_LABELS,
  sideSignalsActive,
  type ProtectionSummaryRow,
} from './domain/strategy-sides.util';
import {
  dexesToLoad,
  dexLabel,
  isKnownUnexecutableMarket,
  pairMarketStatus,
  type PairMarketStatus,
  type PerpMarketCatalogue,
} from './domain/pair-market-status.util';
import { protectiveDistanceLabel } from './domain/protective-distance.util';
import {
  isKnownUnexecutable,
  pairStrategyStatus,
  type PairStrategyStatus,
} from './domain/pair-strategy-status.util';
import {
  pairValidationStatus,
  refusalConcernsProtections,
  refusalSummary,
  type PairValidationStatus,
} from './domain/pair-validation-status.util';
import { AgentExpiryNoticeComponent } from '@shared/components/agent-expiry-notice/agent-expiry-notice.component';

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
    IonItemGroup,
    IonItemDivider,
    IonToggle,
    IonFab,
    IonFabButton,
    IonIcon,
    TitleCasePipe,
    UpperCasePipe,
  ],
  templateUrl: './bot-strategies.page.html',
  styleUrls: ['./bot-strategies.page.scss'],
})
export class BotStrategiesPage extends MenuBasePage {
  private readonly userService = inject(UserService);
  private readonly modalCtrl = inject(ModalController);
  private readonly botService = inject(BotService);
  private readonly hlMarket = inject(HyperliquidMarketService);
  private readonly toastCtrl = inject(ToastController);

  user = signal<ExternalUser | null>(null);
  fetchFn = () => this.userService.getMe();

  botEntries = computed(() =>
    Object.entries(this.user()?.tradingSettings ?? {}).map(([key, value]) => ({ key, value })),
  );

  private readonly save$ = new Subject<Record<string, IExchange>>();

  readonly exitBehaviorLabels = this.botService.exitBehaviorLabels;
  readonly protectiveDistanceLabel = protectiveDistanceLabel;
  readonly refusalSummary = refusalSummary;

  constructor() {
    super();
    addIcons({
      addOutline,
      alertCircleOutline,
      pencilOutline,
      trashOutline,
      optionsOutline,
      swapHorizontalOutline,
      trendingUpOutline,
      trendingDownOutline,
      statsChartOutline,
    });

    this.botService.getExchangeFormMetadata().subscribe();

    /**
     * ⚠️ Le `catchError` est **à l'intérieur** du `switchMap`, et ce n'est pas
     * une préférence de style : posé sur le flux extérieur, il verrait passer
     * la première erreur puis laisserait l'abonnement se terminer, ce qui est
     * exactement le défaut corrigé ici.
     *
     * Il n'y en avait aucun. Une erreur du `PATCH` remontait donc à l'abonné,
     * terminait la souscription, et **toutes les sauvegardes suivantes étaient
     * ignorées en silence** : l'interrupteur restait allumé à l'écran, le
     * compte n'avait rien reçu, et `ion-router-outlet` gardant la page vivante,
     * quitter l'écran puis revenir ne la ressuscitait pas. Sur l'écran qui arme
     * les paires du bot.
     */
    this.save$
      .pipe(
        debounceTime(1000),
        switchMap((tradingSettings) =>
          this.userService.updateStrategy(tradingSettings).pipe(
            catchError((error: unknown) => {
              void this.announceSaveFailure(extractErrorMessage(error as HttpErrorResponse));
              return EMPTY;
            }),
          ),
        ),
        takeUntilDestroyed(),
      )
      .subscribe();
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

  /** `true` quand la seule chose à corriger est l'une des protections de la paire. */
  refusalIsProtective(exchangeKey: string, pair: TradingPair): boolean {
    const verdict = this.validationStatus(exchangeKey, pair);
    return verdict.kind === 'refused' && refusalConcernsProtections(verdict.issues);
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

  /**
   * Le catalogue sous la forme qu'attend le domaine. Tant que la réponse n'est
   * pas là, `dexNames: null` fait rendre `unverified` et rien n'est signalé —
   * même règle que le statut de stratégie : une coupure réseau ne doit pas
   * allumer toutes les paires en rouge.
   */
  private readonly marketCatalogue = computed<PerpMarketCatalogue>(() => {
    const meta = this.marketMeta.value();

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
    return dexLabel(hlPerpDexOf(pair.name) ?? '', this.marketMeta.value()?.dexes ?? null);
  }

  /**
   * Ouvre la paire fautive sur son formulaire, sans rien décider à sa place :
   * le sélecteur y est vide et l'enregistrement bloqué tant qu'aucune
   * stratégie n'est choisie. Désactiver la paire d'office serait à la fois
   * intrusif et inutile — une paire que le bot ignore ne fait déjà rien.
   */
  fixPair(exchangeKey: string, pair: TradingPair, event: Event): void {
    event.stopPropagation();
    // Une paire de l'ancienne forme se migre d'abord : ses autres refus
    // éventuels se liront sur la forme que le bot sait lire.
    if (this.isLegacy(pair)) {
      void this.openMigration(exchangeKey, pair);
      return;
    }
    // Une stratégie refusée pour ses protections se corrige dans le builder, sur la copie de la paire ; tout le
    // reste — marché, stratégie inconnue, règles refusées — dans la modale de la paire. Un marché ou une stratégie
    // inexécutable prime : sans eux, les protections ne servent à rien.
    const fixesProtections =
      !isKnownUnexecutableMarket(this.marketStatus(pair)) &&
      !isKnownUnexecutable(this.strategyStatus(exchangeKey, pair)) &&
      this.refusalIsProtective(exchangeKey, pair);
    void (fixesProtections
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
    if (role === 'confirm' && data) this.applyAdd(data);
  }

  async openEditModal(exchangeKey: string, pair: TradingPair): Promise<void> {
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
    if (role === 'confirm' && data) this.applyEdit(data, pair.name);
  }

  // ------------------------------------------------------------------ //
  //  CRUD operations
  // ------------------------------------------------------------------ //

  private applyAdd({ exchangeKey, pair }: TradingPairModalResult): void {
    this.user.update((user) => {
      if (!user?.tradingSettings?.[exchangeKey]) return user;
      const pairs = [...user.tradingSettings[exchangeKey].pairs, pair];
      return this.patchExchange(user, exchangeKey, { pairs });
    });
    this.triggerSave();
  }

  private applyEdit({ exchangeKey, pair }: TradingPairModalResult, nameRef: string): void {
    this.user.update((user) => {
      if (!user?.tradingSettings?.[exchangeKey]) return user;
      const pairs = user.tradingSettings[exchangeKey].pairs.map((p) =>
        p.name === nameRef ? pair : p,
      );
      return this.patchExchange(user, exchangeKey, { pairs });
    });
    this.triggerSave();
  }

  deletePair(exchangeKey: string, pairName: string): void {
    this.user.update((user) => {
      if (!user?.tradingSettings?.[exchangeKey]) return user;
      const pairs = user.tradingSettings[exchangeKey].pairs.filter((p) => p.name !== pairName);
      return this.patchExchange(user, exchangeKey, { pairs });
    });
    this.triggerSave();
  }

  onExchangeToggle(exchangeKey: string, enabled: boolean): void {
    this.user.update((user) => {
      if (!user?.tradingSettings?.[exchangeKey]) return user;
      return this.patchExchange(user, exchangeKey, { enabled });
    });
    this.triggerSave();
  }

  onPairToggle(exchangeKey: string, pairName: string, enabled: boolean): void {
    this.user.update((user) => {
      if (!user?.tradingSettings?.[exchangeKey]) return user;
      const pairs = user.tradingSettings[exchangeKey].pairs.map((p) =>
        p.name === pairName ? { ...p, enabled } : p,
      );
      return this.patchExchange(user, exchangeKey, { pairs });
    });
    this.triggerSave();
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
  async openPairStrategy(exchangeKey: string, pair: TradingPair): Promise<void> {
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

    this.applyEdit(
      { exchangeKey, pair: { ...pair, strategy: pairStrategyOf(envelope, data.block, usesRules) } },
      pair.name,
    );
  }

  protGroups(entries: ProtectiveOrderEntry[]) {
    const tp = entries.filter((e) => e.tpsl === 'tp');
    const sl = entries.filter((e) => e.tpsl === 'sl');
    const singleLine = tp.length === 1 && sl.length === 1;
    return singleLine ? [tp.concat(sl)] : [tp, sl].filter((g) => g.length);
  }

  /** Les protections de la paire, une ligne par côté — une seule si les deux sont identiques. */
  protectionRows(pair: TradingPair): ProtectionSummaryRow[] {
    return protectionSummary(pair.strategy);
  }

  /**
   * « Long », « Short », ou « Both » pour une ligne qui vaut pour les deux.
   * « Long · Short » renvoyait le SL à la ligne à 360 px (mesuré le 2026-11-23).
   */
  sidesLabel(sides: readonly StrategySideKey[]): string {
    return sides.length > 1 ? 'Both' : SIDE_LABELS[sides[0]];
  }

  /**
   * L'état des règles de chaque côté qui en porte, pour la liste : un côté
   * éteint n'entre plus et ne fait plus sortir sa position, et ça doit se voir
   * sans ouvrir la paire. `[]` pour une stratégie sans règles.
   */
  signalStates(pair: TradingPair): { label: string; active: boolean }[] {
    return SIDE_KEYS.filter((side) => pair.strategy?.[side]?.signals).map((side) => ({
      label: SIDE_LABELS[side],
      active: sideSignalsActive(pair.strategy, side),
    }));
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
   * Montre ce que la migration changerait, et ne l'écrit qu'une fois acceptée,
   * par l'enregistrement de toute modification. Voir `LegacyMigrationModalComponent`.
   */
  async openMigration(exchangeKey: string, pair: TradingPair): Promise<void> {
    const modal = await this.modalCtrl.create({
      component: LegacyMigrationModalComponent,
      componentProps: { pair: () => pair },
      breakpoints: [0, 1],
      initialBreakpoint: 1,
    });
    await modal.present();

    const { data, role } = await modal.onDidDismiss<LegacyMigrationResult>();
    if (role === 'confirm' && data) this.applyEdit({ exchangeKey, pair: data.pair }, pair.name);
  }

  // ------------------------------------------------------------------ //
  //  Private helpers
  // ------------------------------------------------------------------ //

  private patchExchange(
    user: ExternalUser,
    exchangeKey: string,
    patch: Partial<IExchange>,
  ): ExternalUser {
    return {
      ...user,
      tradingSettings: {
        ...user.tradingSettings,
        [exchangeKey]: { ...user.tradingSettings![exchangeKey], ...patch },
      },
    };
  }

  /**
   * Ce qu'un enregistrement refusé laisse à l'écran, dit une fois.
   *
   * ⚠️ Le toast annonce l'échec ; il ne le répare pas. L'interrupteur continue
   * d'afficher ce que l'utilisateur a demandé, alors que le compte tient encore
   * l'état précédent — et plus rien ne le rappelle une fois les quatre secondes
   * passées. Remettre l'écran d'accord avec le compte demanderait de relire le
   * compte, ce que la page ne peut pas faire seule : `RefreshableLayoutComponent`
   * garde sa propre copie des données et n'expose aucun rechargement (le piège
   * déjà rencontré dans `strategies.page.spec.ts`). C'est une décision à part.
   *
   * ⚠️ Sa portée est plus étroite qu'il n'y paraît : un **401** ne l'atteint
   * pas, l'intercepteur déconnectant et redirigeant avant
   * (`auth.interceptor.ts`). Restent les `400`, les `5xx` et le réseau coupé.
   */
  private async announceSaveFailure(reason: string): Promise<void> {
    const toast = await this.toastCtrl.create({
      message: `Not saved — ${reason} The account still holds the previous settings.`,
      color: 'danger',
      duration: 4000,
    });
    await toast.present();
  }

  private triggerSave(): void {
    const tradingSettings = this.user()?.tradingSettings;
    if (tradingSettings) this.save$.next(tradingSettings);
  }
}

/** La clé d'une paire dans les verdicts : l'exchange et le nom, comme le `track` de la liste. */
function pairKey(exchangeKey: string, pair: TradingPair): string {
  return `${exchangeKey}|${pair.name}`;
}
