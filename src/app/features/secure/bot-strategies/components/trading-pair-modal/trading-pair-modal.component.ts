import { CurrencyPipe, TitleCasePipe } from '@angular/common';
import {
  Component,
  computed,
  DestroyRef,
  effect,
  inject,
  input,
  OnInit,
  resource,
  signal,
  ChangeDetectionStrategy,
} from '@angular/core';
import { takeUntilDestroyed, toSignal } from '@angular/core/rxjs-interop';
import {
  AbstractControl,
  FormBuilder,
  FormControl,
  FormGroup,
  ReactiveFormsModule,
  ValidationErrors,
  ValidatorFn,
  Validators,
} from '@angular/forms';
import {
  IonButton,
  IonButtons,
  IonContent,
  IonHeader,
  IonIcon,
  IonInput,
  IonItem,
  IonLabel,
  IonList,
  IonNote,
  IonRange,
  IonSelect,
  IonSelectOption,
  IonSpinner,
  IonText,
  IonTitle,
  IonToggle,
  IonToolbar,
  AlertController,
  ModalController,
  ToastController,
} from '@ionic/angular/standalone';
import { AvailableCapitalService } from '@services/available-capital.service';
import { describeCapitalGap, type AvailableCapital } from '@utils/available-capital.utils';
import { HyperliquidMarketService } from '@services/hyperliquid-market.service';
import { BotService } from '@services/bot.service';
import { NoticeComponent } from '@shared/components/notice/notice.component';
import { MarketPickerModalComponent } from '@shared/components/market-picker-modal/market-picker-modal.component';
import {
  ChartInterval,
  ExitBehaviorMeta,
  IExchange,
  IExchangeStrategy,
  PairDocument,
  PairProvenance,
  PublicStrategyValidationIssue,
  StrategyMeta,
  StrategyParameter,
  StrategySettings,
} from '@syldel/trading-shared-types';
import { addIcons } from 'ionicons';
import {
  addOutline,
  alertCircleOutline,
  checkmarkOutline,
  chevronForwardOutline,
  closeCircle,
  closeOutline,
  removeOutline,
} from 'ionicons/icons';
import {
  catchError,
  combineLatest,
  debounceTime,
  firstValueFrom,
  of,
  startWith,
  switchMap,
} from 'rxjs';
import { StrategyBuilderModalComponent } from '../../../strategies/components/strategy-builder-modal/strategy-builder-modal.component';
import { StrategyPickerModalComponent } from '../../../strategies/components/strategy-picker-modal/strategy-picker-modal.component';
import { isLocallyExecutable } from '../../../strategies/domain/strategy-issues.util';
import { toLocalIssuePath } from '../../../strategies/domain/strategy-path.util';
import { branchSummary } from '../../../strategies/domain/strategy-summary.util';
import { pruneEmptyRuleBranches } from '../../../strategies/domain/strategy-tree.ops';
import { isLegacyPair } from '@syldel/trading-shared-types';
import { pairStrategyOf, type PairStrategyEnvelope } from '../../domain/pair-strategy.util';
import {
  activeLatentsLine,
  activeProtectionsLine,
  SIDE_KEYS,
} from '../../domain/strategy-sides.util';
import {
  blockCanAct,
  documentRules,
  emptyBlock,
  ruleBranchesOf,
  toStrategyDocument,
  withBlockRules,
  type StrategyBlock,
  type StrategyDocument,
} from '../../../strategies/models/strategy-document.model';
import {
  generateStrategyId,
  StrategyLibraryService,
} from '../../../strategies/services/strategy-library.service';
import { StrategyLibrarySyncService } from '../../../strategies/services/strategy-library-sync.service';
import { linkableProvenance } from '../../domain/pair-provenance.util';
import { entryMinimumWarning, ratioAmount } from '../../domain/ratio-amount.util';
import {
  exchangeCatalogue,
  judgeableCatalogue,
  offeredStrategies,
  resolveStrategyMeta,
} from '../../domain/exchange-catalogue.util';
import { hlPerpDexOf } from '@syldel/hl-shared-types';
import {
  dexLabel,
  isKnownUnexecutableMarket,
  pairMarketStatus,
  type PairMarketStatus,
} from '../../domain/pair-market-status.util';
import {
  isKnownUnexecutable,
  pairStrategyStatus,
  type PairStrategyStatus,
} from '../../domain/pair-strategy-status.util';
import { AgentExpiryNoticeComponent } from '@shared/components/agent-expiry-notice/agent-expiry-notice.component';

interface TradingPairForm {
  exchangeKey: FormControl<string>;
  pairName: FormControl<string>;
  strategy: FormControl<StrategyMeta>;
  ratio: FormControl<number>;
  interval: FormControl<ChartInterval>;
  enabled: FormControl<boolean>;
}

export interface TradingPairModalResult {
  exchangeKey: string;
  /** La paire à écrire, provenance comprise quand sa stratégie vient de la bibliothèque. */
  pair: PairDocument;
}

@Component({
  selector: 'app-trading-pair-modal',
  standalone: true,
  imports: [
    AgentExpiryNoticeComponent,
    ReactiveFormsModule,
    TitleCasePipe,
    CurrencyPipe,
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
    IonSelect,
    IonSelectOption,
    IonSpinner,
    IonRange,
    IonToggle,
    IonNote,
    IonText,
    IonInput,
    NoticeComponent,
  ],
  templateUrl: './trading-pair-modal.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  styleUrls: ['./trading-pair-modal.component.scss'],
})
export class TradingPairModalComponent implements OnInit {
  private readonly modalCtrl = inject(ModalController);
  private readonly botService = inject(BotService);
  private readonly fb = inject(FormBuilder);
  private readonly destroyRef = inject(DestroyRef);
  private readonly availableCapitalService = inject(AvailableCapitalService);
  private readonly hlMarket = inject(HyperliquidMarketService);
  private readonly library = inject(StrategyLibraryService);
  private readonly librarySync = inject(StrategyLibrarySyncService);
  private readonly alertCtrl = inject(AlertController);

  /** Voir `prefillFromEditedPair` : l'hydratation n'a lieu qu'une fois. */
  private prefilled = false;
  private readonly toastCtrl = inject(ToastController);

  // ------------------------------------------------------------------
  //  Inputs
  // ------------------------------------------------------------------

  readonly exchanges = input<{ key: string; value: IExchange }[]>([]);
  readonly editPair = input<PairDocument | undefined>();
  readonly editExchangeKey = input<string | undefined>();

  // ------------------------------------------------------------------
  //  State
  // ------------------------------------------------------------------

  isLoadingMetadata = signal(false);
  candleIntervals = signal<ChartInterval[]>([]);
  availableExchanges = signal<string[]>([]);
  strategiesByExchange = signal<Record<string, StrategyMeta[]>>({});
  metadataError = signal(false);
  /**
   * Le catalogue a répondu — distinct de « la liste est vide ».
   *
   * Sans ce drapeau, `strategiesByExchange()` vaut `{}` avant la réponse, ce
   * qu'une lecture naïve prendrait pour « le bot ne propose rien » : toute
   * paire saine serait signalée comme abandonnée le temps du chargement. C'est
   * `catalogueFor` qui le traduit en `null`, le seul état sur lequel ce build
   * s'interdit de juger.
   */
  metadataLoaded = signal(false);
  exitBehaviors = signal<ExitBehaviorMeta[]>([]);

  /** FormGroup reconstruit dynamiquement à chaque changement de strategy */
  strategyParamsForm = signal<FormGroup>(this.fb.group({}));

  /** Paramètres scalaires de la strategy actuellement sélectionnée (hors `rule-builder`). */
  readonly currentStrategyParams = signal<StrategyParameter[]>([]);

  /**
   * La **copie** de stratégie que garde la paire, sous la forme d'un document : son bloc entier —
   * comportement de sortie, et par côté signaux, latents et protections. C'est elle qui
   * s'enregistre, enveloppée du choix de stratégie (`pairStrategyOf`).
   *
   * Depuis l'étape 4d, le builder seul l'édite (`editStrategy`), en mode « copie de la paire » :
   * rien n'entre dans la bibliothèque. Choisir un document de la bibliothèque la **remplace**
   * (`pickRules`), après confirmation si des latents ou protections de la paire en disparaîtraient.
   * Le formulaire ne porte plus ni comportement de sortie ni interrupteurs : avant 4d, il en était
   * un second exemplaire, recopié aux frontières.
   *
   * Un **instantané**, pas une référence : éditer ensuite un document de la bibliothèque ne change
   * pas ce que le bot exécute. `null` : une paire neuve dont la stratégie n'a pas encore été
   * ouverte ; elle s'enregistre alors avec un bloc vide (`emptyBlock`).
   */
  readonly strategyCopy = signal<StrategyDocument | null>(null);

  /**
   * Le document de la bibliothèque dont la copie a été tirée, à sa version du compte (étape 5c2) :
   * posée par `pickRules`, gardée quand le builder édite la copie — la carte dira alors « edited
   * since » —, retirée à l'enregistrement si une stratégie codée est choisie, qui ne garde rien
   * des règles du document. `null` : la copie ne vient pas de la bibliothèque, ou n'y est plus liée.
   */
  readonly provenance = signal<PairProvenance | null>(null);

  /**
   * Le nom du document choisi quand il **n'a pas pu** devenir la provenance : des changements
   * d'ici que le compte n'a pas encore. La paire en garde la copie, sans lien, et la modale le
   * dit plutôt que de le taire.
   */
  readonly unlinkedPick = signal<string | null>(null);

  /** Le passage de synchronisation qui précède un lien est en cours : on n'enregistre pas pendant. */
  readonly linking = signal(false);

  /** Anomalies renvoyées par le bot au dernier enregistrement — il fait autorité. */
  readonly serverIssues = signal<PublicStrategyValidationIssue[]>([]);
  readonly validating = signal(false);

  // ------------------------------------------------------------------
  //  Computed
  // ------------------------------------------------------------------

  /**
   * Le catalogue **tel qu'il n'a pas encore répondu**, ou tel qu'il a répondu.
   *
   * Nommé plutôt que reconstruit à chaque appel : `exchangeCatalogue` distingue
   * quatre situations, et les trois consommateurs ci-dessous doivent partir de
   * la même. C'est ici que `metadataLoaded` se traduit en `null` — « le bot n'a
   * rien dit », par opposition à « le bot n'a rien à proposer ».
   */
  private catalogueFor(exchangeKey: string | undefined) {
    return exchangeCatalogue(
      this.metadataLoaded() ? this.strategiesByExchange() : null,
      exchangeKey,
    );
  }

  /** Catalogue de l'exchange **que le formulaire porte en ce moment**. */
  readonly formCatalogue = computed(() => this.catalogueFor(this.formValue().exchangeKey));

  /**
   * Catalogue de l'exchange **sous lequel la paire est enregistrée**.
   *
   * Distinct du précédent : changer d'exchange dans le formulaire ne change
   * pas là où la paire dort. Juger la stratégie enregistrée sur le catalogue
   * du nouvel exchange produirait une accusation fausse au premier changement.
   */
  private readonly storedCatalogue = computed(() => this.catalogueFor(this.editExchangeKey()));

  /**
   * Options du sélecteur de stratégie — celles de cet exchange, et rien
   * d'autre. Un repli sur le catalogue aplati proposerait les stratégies d'un
   * autre exchange ; voir `exchange-catalogue.util.ts`.
   */
  readonly filteredStrategies = computed(() => offeredStrategies(this.formCatalogue()));

  /**
   * L'exchange choisi pour lequel le bot ne déclare aucune stratégie, s'il y
   * en a un. Le sélecteur est alors vide **et le dit** : sans ce message, un
   * champ sans options serait indiscernable d'un catalogue en cours de
   * chargement ou d'un bug d'affichage.
   */
  readonly undeclaredExchange = computed(() => {
    const catalogue = this.formCatalogue();
    return catalogue.state === 'undeclared' ? catalogue.exchangeKey : null;
  });

  /**
   * La paire enregistrée l'est sur un exchange que le bot ne sert plus.
   *
   * `storedStrategyStatus` rend alors `unknown-shortname` — correct quant à
   * l'exécution, mais « cette stratégie n'est plus proposée » désignerait le
   * mauvais coupable. La bannière substitue le vrai motif.
   */
  readonly storedExchangeUndeclared = computed(
    () => !!this.editPair() && this.storedCatalogue().state === 'undeclared',
  );

  readonly selectableExchanges = computed(() => {
    const fromApi = this.availableExchanges();
    const fromInput = this.exchanges().map((e) => e.key);
    return [...new Set([...fromApi, ...fromInput])];
  });

  /** Le bloc qui s'enregistrera : celui de la copie, ou un bloc vide. */
  private readonly block = computed<StrategyBlock>(
    () => this.strategyCopy()?.block ?? emptyBlock(),
  );

  readonly isEditMode = computed(() => !!this.editPair());

  /**
   * Statut de la stratégie **enregistrée** sur la paire éditée, par opposition
   * à celle que le formulaire porte en ce moment.
   *
   * `unverified` en création, et tant que le catalogue n'a pas répondu : il
   * n'y a rien dont ce build puisse juger, et le dire vaut mieux que rendre un
   * verdict par défaut. Le tri est délégué à `pairStrategyStatus` plutôt que
   * gardé ici par `metadataLoaded` — une paire sans `shortname` du tout est
   * alors signalée sans attendre le réseau, ce qui est certain de toute façon.
   *
   * Le catalogue consulté est celui de l'exchange **enregistré**, pas celui du
   * formulaire : sans quoi changer d'exchange ferait juger la paire sur un
   * catalogue qui n'est pas le sien.
   */
  readonly storedStrategyStatus = computed<PairStrategyStatus>(() => {
    const pair = this.editPair();
    if (!pair) return 'unverified';
    return pairStrategyStatus(pair.strategy, judgeableCatalogue(this.storedCatalogue()));
  });

  /**
   * La bannière explique **pourquoi le sélecteur est vide** : elle disparaît
   * donc dès qu'une stratégie est choisie, sans quoi elle décrirait un état
   * que l'écran ne montre plus. Le formulaire reste invalide tant que rien
   * n'est choisi — la réparation est proposée, jamais appliquée d'office.
   */
  readonly showStalledStrategy = computed(
    () => isKnownUnexecutable(this.storedStrategyStatus()) && !this.formValue().strategy,
  );

  // ------------------------------------------------------------------ //
  //  Market liveness
  // ------------------------------------------------------------------ //

  /**
   * ⚠️ Contrairement à `storedStrategyStatus`, ce verdict porte sur la paire
   * **du formulaire** et non sur celle qui est enregistrée, et c'est délibéré.
   *
   * La bannière de stratégie décrit un sélecteur vide, donc elle doit parler de
   * ce qui est enregistré et s'effacer dès qu'on choisit. Ici il n'y a rien à
   * réparer en dessous : la bannière décrit le marché **qu'on s'apprête à
   * enregistrer**. Juger la valeur du formulaire couvre donc deux cas d'un
   * coup — ouvrir une paire déjà morte, et en choisir une morte à la création,
   * que le sélecteur signale mais que rien ne rappelait ensuite.
   */
  private readonly marketMeta = resource({
    params: computed(
      () => {
        const dex = hlPerpDexOf(this.formValue().pairName ?? '');
        return dex === null ? undefined : { dex };
      },
      { equal: (a, b) => a?.dex === b?.dex },
    ),
    loader: async ({ params }) => ({
      dexes: await firstValueFrom(this.hlMarket.getPerpDexs()),
      universe: (await firstValueFrom(this.hlMarket.getPerpMeta(params.dex))).universe,
    }),
  });

  /** Les marchés lus, ou `null` : pas encore, ou illisibles. `value()` lève sur un échec, et la fiche avec. */
  private readonly markets = computed(() =>
    this.marketMeta.hasValue() ? this.marketMeta.value() : null,
  );

  readonly marketStatus = computed<PairMarketStatus>(() => {
    const pairName = this.formValue().pairName ?? '';
    const meta = this.markets();
    const dex = hlPerpDexOf(pairName);

    return pairMarketStatus(pairName, {
      dexNames: meta ? meta.dexes.flatMap((entry) => (entry ? [entry.name] : [])) : null,
      universeByDex: meta && dex !== null ? new Map([[dex, meta.universe]]) : new Map(),
    });
  });

  readonly showDeadMarket = computed(() => isKnownUnexecutableMarket(this.marketStatus()));

  readonly marketDexName = computed(() =>
    dexLabel(hlPerpDexOf(this.formValue().pairName ?? '') ?? '', this.markets()?.dexes ?? null),
  );

  /**
   * Note expliquant un sélecteur vide **par l'exchange choisi**, et non par la
   * paire enregistrée.
   *
   * Elle couvre ce que la bannière ne couvre pas : une création sur un exchange
   * que le bot ne sert pas, ou un changement d'exchange en cours d'édition.
   * Effacée quand la bannière dit déjà la même chose, pour ne pas écrire deux
   * fois le même diagnostic à deux centimètres d'écart.
   */
  readonly showUndeclaredExchange = computed(
    () =>
      !!this.undeclaredExchange() &&
      !(this.showStalledStrategy() && this.storedExchangeUndeclared()),
  );

  /**
   * Branches de règles déclarées par la stratégie choisie, telles que servies
   * par `/exchanges/meta`. Vide pour une stratégie codée en dur — c'est aussi
   * ce qui décide de l'affichage de la section « rules », plutôt qu'un test sur
   * le `shortname` : le catalogue reste seul juge de ce qu'une stratégie expose.
   */
  readonly ruleBranches = computed(() => ruleBranchesOf(this.formValue().strategy?.parameters));

  readonly usesRules = computed(() => this.ruleBranches().length > 0);

  /**
   * La stratégie de la paire en quelques lignes, sans ouvrir le builder : les branches renseignées
   * (stratégie à règles), les côtés éteints, le comportement de sortie, les latents et les
   * protections actifs. Une garde se lit « No rule », puis ses protections, et non « No rule yet »
   * comme une stratégie vide.
   *
   * Les côtés éteints sont nommés parce que leurs interrupteurs ont quitté ce formulaire (4d) : un
   * côté éteint garde ses règles, qui ne décident pourtant de rien, et les lister seules ferait lire
   * une stratégie longue comme une stratégie des deux côtés.
   */
  readonly strategySummary = computed<string[]>(() => {
    const copy = this.strategyCopy();
    const block = this.block();
    const rules = copy ? documentRules(copy) : undefined;
    const latents = activeLatentsLine(block);
    const protections = activeProtectionsLine(block);
    const exit = this.exitBehaviors().find((eb) => eb.value === block.exitBehavior);
    const off = SIDE_KEYS.filter(
      (side) => block[side]?.signals?.enabled === false && rules?.[side],
    ).map((side) => `${side === 'long' ? 'Long' : 'Short'} rules off`);
    return [
      ...(this.usesRules()
        ? [
            branchSummary(
              rules,
              this.ruleBranches(),
              latents || protections ? 'No rule' : 'No rule yet',
            ),
            ...(off.length > 0 ? [off.join(' · ')] : []),
          ]
        : []),
      `Exit: ${exit?.label ?? block.exitBehavior}`,
      ...(latents ? [`Latent entries: ${latents}`] : []),
      ...(protections ? [`Protections: ${protections}`] : []),
    ];
  });

  /**
   * `true` si la stratégie peut être confiée au bot : aucune anomalie dont ce build soit certain
   * dans ses règles, et quelque chose qui puisse agir — un côté allumé, un latent ou une
   * protection actifs (la règle `NOTHING_CAN_ACT` du bot, `blockCanAct`). Une garde sans aucune
   * règle est donc acceptée. Le verdict serveur reste demandé par-dessus — voir `submit`.
   */
  readonly rulesReady = computed(() => {
    const copy = this.strategyCopy();
    const rules = copy ? pruneEmptyRuleBranches(documentRules(copy)) : {};
    if ((rules.long || rules.short) && !isLocallyExecutable(rules)) return false;
    return blockCanAct(pairStrategyOf({ name: '', shortname: '' }, this.block(), true));
  });

  /** La paire porte-t-elle des latents ou protections qu'un autre bloc remplacerait ? */
  private ordersReplacedBy(next: StrategyBlock): boolean {
    const current = this.block();
    return SIDE_KEYS.some(
      (side) =>
        ((current[side]?.latent?.length ?? 0) > 0 ||
          (current[side]?.protective?.length ?? 0) > 0) &&
        (JSON.stringify(current[side]?.latent ?? []) !== JSON.stringify(next[side]?.latent ?? []) ||
          JSON.stringify(current[side]?.protective ?? []) !==
            JSON.stringify(next[side]?.protective ?? [])),
    );
  }

  // ------------------------------------------------------------------
  //  Form
  // ------------------------------------------------------------------

  private pairNameExistsValidator(): ValidatorFn {
    return (control: AbstractControl): ValidationErrors | null => {
      const exchangeKey = this.form?.getRawValue().exchangeKey;
      const exchange = this.exchanges?.()?.find((e) => e.key === exchangeKey);
      if (!exchange) return null;

      const existingNames = exchange.value.pairs.map((p) => p.name);
      const currentName = this.editPair?.()?.name;
      const conflict = existingNames.filter((n) => n !== currentName).includes(control.value);

      return conflict ? { pairNameExists: true } : null;
    };
  }

  readonly form = this.fb.nonNullable.group<TradingPairForm>({
    exchangeKey: this.fb.nonNullable.control('', Validators.required),
    pairName: this.fb.nonNullable.control('', [
      Validators.required,
      this.pairNameExistsValidator(),
    ]),
    // `null as any` : un contrôle non nullable sans valeur initiale valide. Le
    // validateur `required` refuse `null` tant que rien n'est choisi.
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    strategy: this.fb.nonNullable.control<StrategyMeta>(null as any, Validators.required),
    ratio: this.fb.nonNullable.control(0, [
      Validators.required,
      Validators.min(0),
      Validators.max(100),
    ]),
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    interval: this.fb.nonNullable.control<ChartInterval>(null as any, Validators.required),
    enabled: this.fb.nonNullable.control(true),
  });

  readonly formValue = toSignal(this.form.valueChanges, {
    initialValue: this.form.getRawValue(),
  });

  readonly formStatus = toSignal(this.form.statusChanges, {
    initialValue: this.form.status,
  });

  /**
   * Valide si le form principal, les paramètres dynamiques et — pour une
   * stratégie pilotée par règles — l'arbre lui-même sont exploitables.
   *
   * Sans ce dernier point, choisir « Advanced Logical Rules » sans jamais
   * ouvrir le builder enregistrerait une paire que le bot chargerait pour
   * n'en rien faire.
   */
  readonly isValid = computed(
    () =>
      this.formStatus() === 'VALID' &&
      this.strategyParamsForm().valid &&
      (!this.usesRules() || this.rulesReady()),
  );

  // ------------------------------------------------------------------
  //  Metadata loading
  // ------------------------------------------------------------------

  private loadMetadata(): void {
    this.isLoadingMetadata.set(true);
    this.metadataError.set(false);
    this.form.controls.strategy.disable();
    this.form.controls.interval.disable();

    this.botService.getExchangeFormMetadata().subscribe({
      next: (meta) => {
        this.metadataLoaded.set(true);
        this.candleIntervals.set(meta.intervals);
        this.availableExchanges.set(meta.exchanges);
        this.strategiesByExchange.set(meta.strategies);
        this.exitBehaviors.set(meta.globalOptions?.exitBehaviors ?? []);

        this.form.controls.strategy.enable();
        this.form.controls.interval.enable();
        this.resolveEditedStrategy();
      },
      error: () => {
        this.metadataError.set(true);
        this.isLoadingMetadata.set(false);
      },
      complete: () => this.isLoadingMetadata.set(false),
    });
  }

  /**
   * Rebranche la paire éditée sur l'entrée de catalogue correspondante.
   *
   * Une paire enregistrée porte une `IExchangeStrategy` — du métier, sans
   * `parameters`. Le sélecteur, lui, a besoin de la `StrategyMeta` : c'est
   * elle qui déclare les champs à afficher, y compris les branches de règles.
   * Les faire coïncider ici est ce qui permet de rouvrir en édition une
   * stratégie « advanced-rules » sans que le formulaire ait à deviner son
   * schéma depuis les données.
   *
   * Une stratégie absente du catalogue (renommée, retirée) laisse le contrôle
   * vide plutôt que d'inventer une entrée : le formulaire reste invalide et
   * l'utilisateur doit en choisir une, ce qui vaut mieux qu'enregistrer un
   * `shortname` que le bot n'exécute pas.
   *
   * La recherche porte sur le catalogue de **l'exchange de la paire**, pas sur
   * l'aplatissement de tous les exchanges : celui-ci pouvait charger le
   * sélecteur d'une valeur absente de ses propres options, et le ferait dès
   * que le bot en déclarerait un second. La clé est relue sur le formulaire
   * (`getRawValue`) plutôt que sur `formValue()`, pour ne pas dépendre de
   * l'ordre d'émission des `valueChanges` d'un contrôle qu'on vient
   * d'activer.
   */
  /**
   * Changer d'exchange abandonne une stratégie que le nouveau ne propose pas.
   *
   * Sans cela, le contrôle gardait la `StrategyMeta` de l'exchange précédent :
   * un `ion-select` portant une valeur absente de ses options, et `submit` qui
   * écrivait sur la paire un `shortname` que le bot n'aiguille pas sur cet
   * exchange. Le symptôme est celui du catalogue aplati, atteint sans même
   * éditer une paire.
   *
   * L'abandon est annoncé : vider un champ sans un mot serait la défaillance
   * muette que ce dépôt refuse. Les règles déjà construites, elles, sont
   * conservées — elles appartiennent à l'utilisateur, `usesRules()` les exclut
   * de l'enregistrement tant qu'aucune stratégie ne les réclame, et revenir en
   * arrière doit les retrouver.
   *
   * `not-loaded` ne déclenche rien : effacer un choix sur une absence de
   * réponse serait un verdict rendu sans autorité.
   */
  private dropStrategyNotOfferedBy(exchangeKey: string): void {
    const selected = this.form.getRawValue().strategy;
    if (!selected) return;

    const catalogue = this.catalogueFor(exchangeKey);
    if (catalogue.state === 'not-loaded') return;
    if (resolveStrategyMeta(catalogue, selected.shortname)) return;

    this.form.controls.strategy.reset();
    void this.toast(
      catalogue.state === 'no-exchange'
        ? `“${selected.name}” was cleared — pick an exchange first.`
        : `“${selected.name}” is not offered on ${exchangeKey}.`,
      'warning',
    );
  }

  private resolveEditedStrategy(): void {
    const catalogue = this.catalogueFor(this.form.getRawValue().exchangeKey);
    const meta = resolveStrategyMeta(catalogue, this.editPair()?.strategy?.shortname);

    if (meta) this.form.patchValue({ strategy: meta });
  }

  availableCapital = signal<AvailableCapital | null>(null);
  isLoadingCapital = signal(false);

  /**
   * Suit le capital du marché choisi, **valeurs de départ comprises**.
   *
   * Une paire éditée est recopiée dans le formulaire avant l'abonnement, et `combineLatest` attend
   * que chaque source ait émis : sans `startWith`, rien ne se chargeait à l'édition et la somme du
   * ratio manquait sans un mot (relevé le 2026-12-12). `switchMap` écarte la réponse d'un marché
   * quitté entre-temps, qui s'afficherait sinon sous le nouveau.
   *
   * Le dex ne s'extrait pas du nom : le gateway résout le collatéral depuis le catalogue, et c'est
   * lui qui sait de quel dex relève le marché.
   */
  private followCapital(): void {
    const { exchangeKey, pairName } = this.form.controls;

    combineLatest([
      exchangeKey.valueChanges.pipe(startWith(exchangeKey.value)),
      pairName.valueChanges.pipe(startWith(pairName.value)),
    ])
      .pipe(
        debounceTime(200),
        switchMap(([exchange, name]) => {
          if (exchange !== 'hyperliquid' || !name) return of(null);

          this.isLoadingCapital.set(true);
          return this.availableCapitalService
            .getAvailableCapital(name)
            .pipe(catchError(() => of<AvailableCapital>({ status: 'unavailable' })));
        }),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe((capital) => {
        this.availableCapital.set(capital);
        this.isLoadingCapital.set(false);
      });
  }

  /** La valeur de la position que le ratio ouvrirait, ou `null` sans capital lu. */
  readonly ratioInUsd = computed(() =>
    ratioAmount(this.availableCapital(), this.formValue().ratio ?? 0),
  );

  /** Ce que l'écran doit dire d'un montant que l'exchange refuserait. */
  readonly ratioWarning = computed(() => entryMinimumWarning(this.ratioInUsd()));

  /** Ce que l'écran doit dire quand il n'y a pas de montant à afficher. */
  readonly capitalGap = computed(() => describeCapitalGap(this.availableCapital()));

  // ------------------------------------------------------------------
  //  Dynamic params form builder
  // ------------------------------------------------------------------

  /**
   * Reconstruit le FormGroup des paramètres dynamiques à chaque fois que la
   * strategy change.
   *
   * Les paramètres `rule-builder` en sont exclus : ils n'alimentent pas
   * `settings` mais `rules`, et se saisissent dans le builder, pas dans un
   * contrôle de formulaire. Les y laisser produisait des contrôles `null`
   * enregistrés tels quels sur le compte utilisateur.
   */
  private buildStrategyParamsForm(
    params: StrategyParameter[],
    existingValues?: Record<string, unknown>,
  ): void {
    const scalars = params.filter((param) => param.type !== 'rule-builder');
    const controls: Record<string, FormControl> = {};

    for (const param of scalars) {
      const savedValue = existingValues?.[param.id];
      const initialValue = savedValue !== undefined ? savedValue : param.defaultValue;

      const validators = [];
      if (param.type === 'number') {
        validators.push(Validators.required);
      }

      controls[param.id] = this.fb.nonNullable.control(initialValue, validators);
    }

    this.strategyParamsForm.set(this.fb.group(controls));
    this.currentStrategyParams.set(scalars);
  }

  // ------------------------------------------------------------------
  //  Lifecycle
  // ------------------------------------------------------------------

  constructor() {
    addIcons({
      alertCircleOutline,
      closeOutline,
      checkmarkOutline,
      closeCircle,
      removeOutline,
      addOutline,
      chevronForwardOutline,
    });

    // Reconstruction du form dynamique à chaque changement de strategy
    effect(() => {
      const strategy = this.formValue().strategy;
      const params = strategy?.parameters ?? [];
      this.buildStrategyParamsForm(params);
    });
  }

  ngOnInit(): void {
    this.prefillFromEditedPair();

    this.form.controls.exchangeKey.valueChanges
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((exchangeKey) => {
        this.form.controls.pairName.updateValueAndValidity({ emitEvent: false });
        this.dropStrategyNotOfferedBy(exchangeKey);
      });

    this.loadMetadata();

    this.followCapital();
  }

  /**
   * Recopie la paire éditée dans le formulaire, **une seule fois**.
   *
   * Ce pré-remplissage vivait dans un `effect`, qui se ré-exécutait à chaque
   * fermeture d'une modale ouverte par-dessus celle-ci : tout ce que
   * l'utilisateur avait saisi entre-temps repartait aux valeurs enregistrées.
   * Le défaut passait inaperçu tant que la seule sous-modale était le sélecteur
   * de marché, qui réécrit `pairName` après coup ; le builder de règles, lui,
   * voyait ses règles effacées en revenant. Hydrater n'est pas dériver : ça se
   * fait à l'ouverture, pas à chaque notification.
   *
   * `strategy` est volontairement absent du patch : le contrôle porte une
   * `StrategyMeta` (le *schéma* du formulaire), que seul `/exchanges/meta`
   * fournit — voir `resolveEditedStrategy`, appelé une fois le catalogue chargé.
   *
   * Le drapeau ne protège pas d'un second `ngOnInit`, qu'Angular n'appelle pas :
   * il fait de « hydrater une fois » une propriété de cette méthode plutôt
   * qu'une conséquence de l'endroit d'où on l'appelle. C'est ce qui la rend
   * vérifiable sans rejouer le cycle de vie d'une modale Ionic, et ce qui
   * empêche le défaut de revenir par un autre déclencheur.
   */
  private prefillFromEditedPair(): void {
    if (this.prefilled) return;

    const pair = this.editPair();
    if (!pair) return;

    this.prefilled = true;

    this.form.patchValue({
      exchangeKey: this.editExchangeKey() ?? '',
      pairName: pair.name,
      ratio: pair.ratio,
      interval: pair.interval,
      enabled: pair.enabled,
    });

    // Le bloc entier — comportement de sortie, règles des deux côtés actives ou non, latents et
    // protections —, stratégie codée comprise : c'est lui que le builder rouvre et qui
    // s'enregistre. Désactiver un côté ne doit pas effacer ses règles au prochain enregistrement.
    this.strategyCopy.set(
      pair.strategy ? toStrategyDocument(pair.strategy, generateStrategyId()) : null,
    );
    this.provenance.set(pair.provenance ?? null);
  }

  // ------------------------------------------------------------------
  //  UI helpers
  // ------------------------------------------------------------------

  async openMarketPicker(): Promise<void> {
    const modal = await this.modalCtrl.create({
      component: MarketPickerModalComponent,
      componentProps: {
        exchangeKey: () => this.form.controls.exchangeKey.value,
        initialValue: () => this.form.controls.pairName.value,
      },
      breakpoints: [0, 1],
      initialBreakpoint: 1,
    });
    await modal.present();

    const { data, role } = await modal.onDidDismiss<string>();
    if (role === 'confirm' && data) {
      this.form.patchValue({ pairName: data });
    }
  }

  compareStrategies = (s1: StrategyMeta, s2: StrategyMeta): boolean =>
    s1 && s2 ? s1.shortname === s2.shortname : s1 === s2;

  readonly pinFormatter = (value: number) => `${value}%`;

  adjustRatio(delta: number): void {
    const current = this.form.getRawValue().ratio;
    const next = Math.min(100, Math.max(0, current + delta));
    this.form.patchValue({ ratio: next });
  }

  // ------------------------------------------------------------------
  //  Rules
  // ------------------------------------------------------------------

  /**
   * Reprend une stratégie de la bibliothèque : son **bloc entier** devient la copie de la paire
   * (décidé le 2026-11-27, étape 4d). Un document porte depuis 4a ses latents et protections ;
   * garder ceux de la paire sous d'autres règles ferait un mélange que rien n'a backtesté.
   *
   * Quand la paire a des latents ou protections que ce choix remplacerait, une confirmation le dit
   * avant : des SL et TP qui disparaissent ne se découvrent pas après l'enregistrement.
   *
   * Depuis 5c2, le choix **lie** la paire au document (`provenance`), à la version que le compte
   * range. Un passage de synchronisation le précède : un autre appareil a pu changer le document,
   * et c'est la version du compte, contenu compris, qui devient la copie. Un document dont des
   * changements d'ici n'ont pas rejoint le compte n'a pas de version à nommer : la paire en prend
   * la copie sans lien, et la modale le dit (`unlinkedPick`).
   */
  async pickRules(): Promise<void> {
    await this.library.load();

    const modal = await this.modalCtrl.create({
      component: StrategyPickerModalComponent,
      componentProps: {
        multiple: () => false,
        attachedIds: () => [],
      },
      breakpoints: [0, 1],
      initialBreakpoint: 1,
    });
    await modal.present();

    const { data, role } = await modal.onDidDismiss<string[]>();
    if (role !== 'confirm' || !data?.length) return;

    this.linking.set(true);
    try {
      await this.librarySync.sync();
    } finally {
      this.linking.set(false);
    }

    const entry = this.library.entryOf(data[0]);
    if (!entry) {
      await this.toast(
        'This strategy has left your library meanwhile — the sync log in Strategies says why.',
        'warning',
      );
      return;
    }
    const document = entry.document;

    if (this.ordersReplacedBy(document.block) && !(await this.confirmReplace(document))) {
      return;
    }

    const provenance = linkableProvenance(entry);
    this.strategyCopy.set(document);
    this.provenance.set(provenance);
    this.unlinkedPick.set(provenance ? null : document.name);
    this.serverIssues.set([]);
  }

  /**
   * Un document sans aucun ordre ne « remplace » rien : il **retire** ceux de la paire. Le dire
   * ainsi, parce que « brings its own latent entries » sur un brouillon vide faisait lire une
   * substitution là où la paire allait perdre ses SL et TP (vu dans le navigateur le 2026-11-27).
   */
  private async confirmReplace(document: StrategyDocument): Promise<boolean> {
    const bringsOrders = SIDE_KEYS.some(
      (side) =>
        (document.block[side]?.latent?.length ?? 0) > 0 ||
        (document.block[side]?.protective?.length ?? 0) > 0,
    );
    const alert = await this.alertCtrl.create(
      bringsOrders
        ? {
            header: 'Replace latent entries and protections?',
            message:
              `“${document.name}” brings its own latent entries and protections. ` +
              `This pair's current ones would be replaced when you save it.`,
            buttons: [
              { text: 'Cancel', role: 'cancel' },
              { text: 'Replace', role: 'confirm' },
            ],
          }
        : {
            header: 'Remove latent entries and protections?',
            message:
              `“${document.name}” has no latent entry and no protection. ` +
              `This pair's current ones would be removed when you save it.`,
            buttons: [
              { text: 'Cancel', role: 'cancel' },
              { text: 'Remove', role: 'confirm' },
            ],
          },
    );
    await alert.present();
    const { role } = await alert.onDidDismiss();
    return role === 'confirm';
  }

  /**
   * Ouvre le builder sur la copie de la paire (étape 4d) : comportement de sortie, règles, latents
   * et protections, avec les branches que le catalogue déclare pour la stratégie choisie — aucune
   * pour une stratégie codée. Le builder la rend sans rien écrire dans la bibliothèque, après le
   * verdict du bot sur la stratégie réelle de la paire (`pairCopy`).
   *
   * Une stratégie codée n'a pas de signaux (`SIGNALS_ON_CODED_STRATEGY`) : ceux que la copie
   * porterait encore, d'une stratégie à règles choisie avant, ne lui sont pas montrés. Ils
   * partiraient de toute façon à l'enregistrement (`pairStrategyOf`).
   */
  async editStrategy(): Promise<void> {
    const meta = this.form.getRawValue().strategy;
    if (!meta) return;

    const base =
      this.strategyCopy() ??
      toStrategyDocument({ name: this.draftRuleName(), ...emptyBlock() }, generateStrategyId());
    const initial: StrategyDocument = this.usesRules()
      ? base
      : { ...base, block: withBlockRules(base.block, {}) };

    const modal = await this.modalCtrl.create({
      component: StrategyBuilderModalComponent,
      componentProps: {
        initialDocument: () => initial,
        branches: () => this.ruleBranches(),
        pairCopy: () => ({
          pairName: this.form.getRawValue().pairName || 'New pair',
          envelope: this.envelope(meta),
        }),
      },
      breakpoints: [0, 1],
      initialBreakpoint: 1,
    });
    await modal.present();

    const { data, role } = await modal.onDidDismiss<StrategyDocument>();
    if (role !== 'confirm' || !data) return;

    this.strategyCopy.set(data);
    this.serverIssues.set([]);
  }

  /** L'enveloppe de la stratégie choisie : son entrée de catalogue, et les réglages saisis. */
  private envelope(meta: StrategyMeta): PairStrategyEnvelope {
    return {
      name: meta.name,
      shortname: meta.shortname,
      ...(meta.description ? { description: meta.description } : {}),
      settings: this.strategyParamsForm().getRawValue() as StrategySettings,
    };
  }

  /**
   * Chemin d'une anomalie dans le vocabulaire de l'éditeur de règles.
   *
   * Le serveur situe depuis la stratégie entière (`strategy.long.signals…`), ce
   * qui ne correspond à rien de ce que l'utilisateur voit. Une anomalie hors de
   * l'arbre garde son chemin d'origine.
   */
  issuePath(issue: PublicStrategyValidationIssue): string {
    return toLocalIssuePath(issue.path) ?? issue.path;
  }

  /** Nom proposé pour une stratégie créée depuis une paire. */
  private draftRuleName(): string {
    const pairName = this.form.getRawValue().pairName;
    return pairName ? `${pairName} rules` : 'New strategy';
  }

  // ------------------------------------------------------------------
  //  Modal actions
  // ------------------------------------------------------------------

  async submit(): Promise<void> {
    if (!this.isValid() || this.validating() || this.linking()) return;

    const formValue = this.form.getRawValue();
    const strategy = this.buildStrategy(formValue.strategy);

    // Le verdict du bot, pour toute stratégie : depuis 4d, une stratégie codée porte elle aussi un
    // bloc édité ici — comportement de sortie, latents, protections.
    if (!(await this.approvedByBot(strategy))) return;

    // Une stratégie codée n'emporte rien des règles du document : la lier à lui ferait dire « From
    // “X” v3 » d'une paire qui n'en exécute pas une condition.
    const provenance = this.usesRules() ? this.provenance() : null;
    const result: TradingPairModalResult = {
      exchangeKey: formValue.exchangeKey,
      pair: {
        name: formValue.pairName,
        ratio: formValue.ratio,
        interval: formValue.interval,
        enabled: formValue.enabled,
        strategy,
        ...(provenance ? { provenance } : {}),
      },
    };

    this.modalCtrl.dismiss(result, 'confirm');
  }

  dismiss(): void {
    this.modalCtrl.dismiss(null, 'cancel');
  }

  // ------------------------------------------------------------------
  //  Private helpers
  // ------------------------------------------------------------------

  /**
   * La stratégie telle qu'elle sera enregistrée sur le compte : des données métier, aucune
   * métadonnée d'affichage — `StrategyMeta.parameters` décrit un formulaire, et le recopier dans
   * la configuration y faisait vieillir une copie du catalogue. L'enveloppe vient du choix de
   * stratégie, le bloc de la copie (`pairStrategyOf`).
   */
  private buildStrategy(meta: StrategyMeta): IExchangeStrategy {
    const editPair = this.editPair();
    // Une paire de l'ancienne forme porte ses latents et protections là où le bloc ne les lit
    // pas : les reconduire en silence les perdrait. La page fait migrer avant d'ouvrir cette
    // modale ; ceci en est le filet.
    if (editPair && isLegacyPair(editPair)) {
      throw new Error(
        `Pair "${editPair.name}" is still in the pre-0.36.0 shape: migrate it before editing it.`,
      );
    }

    return pairStrategyOf(this.envelope(meta), this.block(), this.usesRules());
  }

  /**
   * Verdict du bot avant d'écrire la paire sur le compte utilisateur.
   *
   * La validation locale ne suffit pas : elle s'appuie sur une copie compilée
   * des catalogues, que le bot peut avoir dépassée. Un refus garde la modale
   * ouverte, pour que le rapport soit lu plutôt qu'emporté par la fermeture.
   *
   * Bot injoignable : on avertit et on laisse passer, comme le builder. Une
   * paire mal formée sera de toute façon refusée à l'exécution, alors qu'un
   * blocage rendrait la configuration impossible dès que le service tousse.
   */
  private async approvedByBot(strategy: IExchangeStrategy): Promise<boolean> {
    this.validating.set(true);
    this.serverIssues.set([]);

    try {
      const result = await firstValueFrom(this.botService.validateStrategy(strategy));
      if (result.valid) return true;

      this.serverIssues.set(result.issues);
      await this.toast('The bot rejected this strategy — see below.', 'danger');
      return false;
    } catch {
      await this.toast('The bot could not be reached to validate this strategy.', 'warning');
      return true;
    } finally {
      this.validating.set(false);
    }
  }

  private async toast(message: string, color: string): Promise<void> {
    const toast = await this.toastCtrl.create({ message, color, duration: 4000 });
    await toast.present();
  }
}
