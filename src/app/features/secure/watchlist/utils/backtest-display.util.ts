import { formatDate, formatNumber } from '@angular/common';
import {
  signalRulesOf,
  type BacktestCurrentDrawdown,
  type BacktestDrawdown,
  type BacktestEntryCause,
  type BacktestEntryGroup,
  type BacktestExitCauseKind,
  type BacktestExitLeg,
  type BacktestFees,
  type BacktestReport,
  type BacktestStats,
  type ChartInterval,
  type IExchangeStrategy,
  type PositionSide,
} from '@syldel/trading-shared-types';
import { formatRatePercent } from '@utils/fee-rate.utils';
import { candleIntervalOf } from '@utils/hl-interval.utils';
import { INTERVAL_LABELS } from '../models/watchlist-item.model';

/**
 * ============================================================================
 * 📈 BACKTEST DISPLAY
 * Ce que l'écran tire du `BacktestReport` servi par le bot — sans jamais le
 * recalculer.
 *
 * Le rapport vient de `buildBacktestReport` (trading-shared-types), exécuté par
 * le bot : c'est lui qui fait autorité. Ici on ne fait que choisir quoi montrer
 * et comment l'arrondir. Un chiffre recalculé côté app pourrait diverger du
 * bot en silence ; un chiffre arrondi pour l'affichage ne le peut pas.
 * ============================================================================
 */

/**
 * Les écarts connus entre la simulation et le bot. Affichés **avec** les
 * chiffres, jamais seuls : ils se lisent sinon comme « ce que la stratégie
 * aurait rapporté ». Voir docs/watchlist/chart-overlays.md.
 *
 * ⚠️ C'est le seul endroit qui dise **de quoi** un chiffre est net : cette liste
 * doit suivre `buildBacktestReport`, sinon elle dément l'écran qui la porte.
 * Vérifié dans le navigateur le 2026-10-11, après que le rapport soit passé net
 * de frais (types partagés 0.27.0) : le résumé affichait la puce « net of fees »
 * à deux lignes d'une note qui disait encore « with no fees », les deux dans le
 * même bloc. Aucun test ne l'avait vu — il y en a un maintenant.
 *
 * La ligne sur les drawdowns annonçait un écart que l'écran ne pouvait pas
 * montrer : TradingView publie un « max drawdown (close-to-close) » **et** un
 * « (intrabar) », nous n'avions que le premier. Depuis les types partagés
 * 0.31.0 le rapport porte les deux, et la note ne prévient plus d'un manque —
 * elle dit comment lire deux chiffres présents. Mesuré le 2026-10-13 sur nos
 * cinq jeux, en achat-conservation, l'intrabar était plus profond de **0,76 à
 * 2,79 points** (l'écart grandit sur les séries courtes : `xyz:BRENTOIL` en 1 j
 * est le pire), toujours dans le même sens.
 *
 * ⚠️ « even it is a lower bound » n'est pas une précaution de style : le sommet
 * de la mesure intra-bougie est lu sur les **clôtures**, jamais sur l'extrême
 * favorable d'une bougie, parce qu'apparier un plus haut et un plus bas à
 * l'intérieur d'une bougie supposerait un ordre que l'OHLC ne donne pas. Un vrai
 * sommet intra-bougie creuserait donc davantage.
 *
 * C'est aussi pourquoi ce n'est plus une constante : depuis la version 0.28.0
 * le rapport porte le palier qu'il a appliqué, et la liste le **lit** au lieu
 * de le taire. Une liste figée ne peut pas suivre une donnée qui vient du
 * serveur.
 *
 * Depuis la version 0.38.0, le bot rejoue la stratégie entière — une position à
 * la fois, `exitBehavior`, latents limite et protections — et facture **par
 * rôle**. La note disait jusque-là que take-profit, stop-loss, latents et
 * comportement de sortie n'étaient pas simulés : laissée telle quelle, elle
 * aurait fait lire un chiffre protégé comme un chiffre nu. Elle dit désormais
 * comment chaque ordre est rempli, et la convention qui tranche l'ordre des prix
 * dans une bougie, que l'OHLC ne donne pas (celle de Freqtrade : le pire
 * d'abord).
 */
export function backtestLimits(fees: readonly BacktestFees[]): readonly string[] {
  return [
    'Simplified simulation — not what the bot would have earned.',
    "Signals fill at their candle's close, stops and targets at their trigger — or at the open " +
      'when it gapped past —, as taker; a limit order fills whole, at its price, as maker, only ' +
      'once the price trades through it.',
    feeLine(fees),
    'The bot fills a signal ~30 s after that close, not at it — measured around 1 basis point ' +
      'against the trade on a momentum strategy, and its sign depends on the strategy.',
    'Within a candle the order of prices is unknown: the worst is assumed first — a stop ' +
      'before a target — and the trades it decides are counted.',
    'The simulation passes once per candle, at its close; the bot may pass several times, so ' +
      'an order that follows the price moves less often here.',
    "Drawdowns are given twice: on candle closes, and at each candle's worst point — " +
      'the second is the deeper, and even it is a lower bound.',
    holdLine(fees),
    'Each position counts at its share of the allocation; returns are added, not compounded.',
  ];
}

/**
 * ⚠️ **Le délai d'exécution est une limite documentée, pas un défaut en
 * attente.** Le backtest exécute au close de la bougie du signal, le bot
 * exécute 30 s après la frontière (`resolveLivePrice`, source
 * `last-candle-close`). Mesuré le 2026-10-14 sur 162 signaux réels d'une
 * stratégie de croisement HMA (BTC, ETH, SOL, 15 min, 3 jours), en comptant
 * l'écart dans le sens qui dessert le trade — un achat souffre d'une hausse,
 * une vente d'une baisse :
 *
 * - **+1,53 point de base en moyenne** par exécution, intervalle de confiance
 *   à 95 % `[0,22 ; 3,00]`, t = 2,14, et **50,6 %** d'exécutions défavorables.
 *   Le biais existe donc, mais il est petit devant son propre bruit
 *   (écart-type 9,13) : c'est la moyenne qui penche, pas la médiane (+0,39) ;
 * - la mesure porte sur **+60 s**, faute de bougies sous la minute : si la
 *   dérive s'accumule linéairement, le vrai chiffre à +30 s est de l'ordre de
 *   **0,8 point de base**. C'est une inférence, pas un relevé ;
 * - projeté sur 302 trades, de 4 à 9 points de rendement, contre **27 points**
 *   pour les frais déjà comptés.
 *
 * Corriger coûterait une seconde série de bougies d'une minute à chaque
 * backtest — 24 requêtes pour 500 bougies de 4 h, contre la règle qui passe
 * avant tout — pour un biais dont le **signe dépend du type de stratégie** :
 * un croisement de moyennes est du momentum, le prix continue dans le sens du
 * signal ; un retour à la moyenne irait plausiblement dans l'autre sens.
 *
 * ⚠️ Et aligner l'exécution sur l'ouverture de la bougie suivante, comme
 * Freqtrade (« Entries happen at open-price ») et TradingView (défaut du
 * simulateur), ne changerait **rien** : sur un marché continu, `open(T)` vaut
 * `close(T−1 min)` à 0,12 point de base près, identiques au tick près dans 33
 * à 42 % des cas. Méthode et relevé complets :
 * `nest-trading-bot/docs/trading/execution-price-gap.md`.
 */

/**
 * La ligne qui dit **de quoi** les chiffres sont nets.
 *
 * Les taux viennent du rapport (`BacktestReport.fees`, par rôle depuis les types
 * partagés 0.38.0) et jamais d'ici : les reproduire côté app en ferait une
 * seconde source de vérité, qui divergerait en silence le jour où le bot
 * passerait au palier réel de l'utilisateur. D'où une fonction plutôt qu'une
 * constante.
 */
function feeLine(fees: readonly BacktestFees[]): string {
  const REST = 'funding and slippage are not counted';
  const distinct = distinctFees(fees);

  // Aucun barème lisible : on ne nomme rien plutôt que de nommer au hasard. Le
  // cas ne devrait pas se produire — `buildBacktestReport` refuse un taux non
  // fini ou négatif — mais l'écran ne doit pas inventer pour autant.
  if (distinct.length === 0) {
    return `Net of the trading fees the server applies; ${REST}.`;
  }

  // Un barème nul est un barème **choisi** : celui qui isole ce que les frais
  // coûtent. Annoncer « net de 0 % » ferait lire un net là où il y a un brut.
  if (distinct.length === 1 && distinct[0]!.maker === 0 && distinct[0]!.taker === 0) {
    return `No fees charged; ${REST} either.`;
  }

  if (distinct.length === 1) {
    return `Net of ${schedule(distinct[0]!)} per side; ${REST}.`;
  }

  // Deux stratégies au même écran peuvent porter deux barèmes : une note qui
  // n'en nommerait qu'un serait fausse pour l'autre.
  return `Net of fees charged at different rates per strategy (${distinct.map(schedule).join('; ')}); ${REST}.`;
}

function schedule(fees: BacktestFees): string {
  return `${percentPerSide(fees.maker)} maker / ${percentPerSide(fees.taker)} taker`;
}

/** Les barèmes lisibles, sans doublon, du moins cher au plus cher en taker. */
function distinctFees(fees: readonly BacktestFees[]): BacktestFees[] {
  const byKey = new Map<string, BacktestFees>();
  for (const entry of fees) {
    if (!isUsableFee(entry?.maker) || !isUsableFee(entry?.taker)) continue;
    byKey.set(`${entry.maker}/${entry.taker}`, { maker: entry.maker, taker: entry.taker });
  }
  return [...byKey.values()].sort((a, b) => a.taker - b.taker || a.maker - b.maker);
}

function isUsableFee(fee: number | undefined): fee is number {
  return typeof fee === 'number' && Number.isFinite(fee) && fee >= 0;
}

/**
 * Ce que la référence ne paie pas, chiffré.
 *
 * Le hold est **brut**, comme chez TradingView (« Buy & hold return ») et
 * Freqtrade (`market_change`) — et l'écart va dans le sens prudent : il avantage
 * la référence, donc désavantage la stratégie. Le taire laisserait croire que
 * les deux colonnes sont comptées pareil ; le dire sans le chiffrer ne
 * permettrait pas de corriger de tête. D'où l'aller-retour, calculé au taux
 * **taker** du rapport : un achat-conservation entre et sort au marché.
 */
function holdLine(fees: readonly BacktestFees[]): string {
  const distinct = distinctFees(fees);
  const roundTrip = distinct.length === 1 ? distinct[0]!.taker * 2 : null;

  if (roundTrip === null || roundTrip === 0) {
    return 'Buy and hold pays no fee here, where the strategy pays one per side.';
  }
  return (
    `Buy and hold pays no fee here — the round trip it is spared would cost it ` +
    `${formatRatePercent(roundTrip)}.`
  );
}

/**
 * `0.00035` → `0.035%`.
 *
 * Délègue à `@utils/fee-rate.utils`, qui porte la même règle pour l'écran des
 * frais : deux copies d'un même arrondi finissent par diverger. Et celle-ci
 * avait déjà son piège — tous les paliers ne tombent pas juste (`0.00035 * 100`
 * rend `0.034999999999999996`), mais le palier de base (`0.00045`) si, de sorte
 * qu'une mutation retirant l'arrondi y a survécu jusqu'au 2026-10-11.
 */
function percentPerSide(fee: number): string {
  return formatRatePercent(fee);
}

/** `+1.23%`, `-0.40%` : le signe toujours écrit, pour qu'un gain ne se lise pas comme une perte. */
export function formatPercent(value: number, digits = 2): string {
  const rounded = value.toFixed(digits);
  // `-0.00` après arrondi n'est pas une perte : l'afficher ainsi alarmerait pour rien.
  if (Number(rounded) === 0) return `${(0).toFixed(digits)}%`;
  return `${value > 0 ? '+' : ''}${rounded}%`;
}

/**
 * La teinte d'un pourcentage, jugée sur la valeur **affichée** et non sur la
 * valeur brute : un +0,004 % s'affiche `0.00%`, et le colorer en vert dirait un
 * gain que le texte ne montre pas. Constaté sur un rapport réel.
 */
export function percentTone(value: number, digits = 2): 'up' | 'down' | null {
  const rounded = Number(value.toFixed(digits));
  return rounded > 0 ? 'up' : rounded < 0 ? 'down' : null;
}

/**
 * Les bornes de la pire baisse, prêtes à l'affichage.
 *
 * `BacktestDrawdown` porte `peakTime` et `troughTime` depuis les types partagés
 * 0.26.0 et aucun écran ne les lisait — alors que la profondeur seule ne dit pas
 * si une chute de 12 % s'est jouée en trois heures ou en trois mois. Les deux
 * références publient cette durée à côté du chiffre : Freqtrade sort
 * « Drawdown start / end / duration », TradingView une « max drawdown duration ».
 *
 * ⚠️ `peakTime: null` ne veut **pas** dire « pas de sommet ». Depuis les types
 * partagés 0.30.0, le sommet est planché au capital intact, et ce `null` désigne
 * un sommet qui est le **début de la fenêtre** : aucune bougie ne l'a touché,
 * parce que la courbe n'est jamais remontée au capital de départ. C'est le cas
 * courant d'une position ouverte sur la première bougie, dont le frais d'entrée
 * fait plonger la courbe sous 1 avant tout autre point. D'où `rangeStart` en
 * second argument — rendre ce `null` à un `DatePipe` afficherait le 1er janvier
 * 1970.
 *
 * Le discriminant est `troughTime` et non `depthPercent` : le rapport ne pose un
 * creux que lorsqu'il a mesuré une baisse, donc un creux implique une profondeur
 * non nulle, quand l'inverse se déduit moins sûrement d'un flottant.
 */
export interface DrawdownWindow {
  /** Bougie du sommet, ou `rangeStart` quand le sommet est le début de la fenêtre. */
  fromTime: number;
  toTime: number;
  /** `0` quand le sommet et le creux tombent au même instant. */
  durationMs: number;
  /** `true` quand `fromTime` est le début de la fenêtre et non une bougie observée. */
  fromRangeStart: boolean;
}

export function drawdownWindow(
  drawdown: BacktestDrawdown,
  rangeStart: number | null,
): DrawdownWindow | null {
  // Un début `null` est une fenêtre sans bougie (types partagés 0.62.0), donc sans creux non plus.
  if (drawdown.troughTime === null || rangeStart === null) return null;

  const fromTime = drawdown.peakTime ?? rangeStart;
  return {
    fromTime,
    toTime: drawdown.troughTime,
    durationMs: drawdown.troughTime - fromTime,
    fromRangeStart: drawdown.peakTime === null,
  };
}

/**
 * Depuis quand la courbe est sous son sommet, quand elle y est **encore**.
 *
 * `currentDrawdown` (types partagés 0.31.0) ne porte pas de creux : son point de
 * mesure est la dernière bougie. On la lui donne donc, et la fenêtre qui en sort
 * se lit « depuis ce sommet, et depuis ce temps-là » — la question qu'un
 * maximum, refermé ou non, ne distingue pas.
 *
 * Passe par `drawdownWindow` plutôt que de refaire la substitution du sommet
 * nul : c'est la même règle, et deux copies finiraient par en appliquer deux.
 */
export function underwaterWindow(
  current: BacktestCurrentDrawdown,
  rangeStart: number | null,
  lastCandleTime: number | null,
): DrawdownWindow | null {
  // Jugé sur la valeur **affichée**, comme `percentTone` : un recul de 0,004 %
  // s'écrit `0.00%`, et annoncer un compte sous son sommet pour ça alarmerait là
  // où le chiffre montre zéro.
  if (lastCandleTime === null || percentTone(-current.depthPercent) !== 'down') return null;

  return drawdownWindow(
    { depthPercent: current.depthPercent, peakTime: current.peakTime, troughTime: lastCandleTime },
    rangeStart,
  );
}

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/**
 * `2 d 12 h`, `4 h 30 min`, `45 min`.
 *
 * Deux unités au plus : la troisième n'a jamais changé une lecture, et la place
 * manque sur un téléphone. Une durée négative ou non finie rend `?` plutôt qu'un
 * chiffre inventé — elle ne peut venir que d'un rapport incohérent, et un
 * rapport incohérent doit se voir (voir CLAUDE.md, « aucune défaillance muette »).
 */
export function formatDuration(ms: number): string {
  if (!Number.isFinite(ms) || ms < 0) return '?';
  // Aucune bougie ne dure moins d'une minute, donc ce cas vient d'un intervalle
  // qu'Hyperliquid ne sert pas encore : afficher « 0 min » le nierait.
  if (ms < MINUTE) return '< 1 min';

  const days = Math.floor(ms / DAY);
  const hours = Math.floor((ms % DAY) / HOUR);
  const minutes = Math.floor((ms % HOUR) / MINUTE);

  if (days > 0) return hours > 0 ? `${days} d ${hours} h` : `${days} d`;
  if (hours > 0) return minutes > 0 ? `${hours} h ${minutes} min` : `${hours} h`;
  return `${minutes} min`;
}

const PRICE_FORMAT = new Intl.NumberFormat('en-US', { maximumSignificantDigits: 6 });

/**
 * Un prix lisible quelle que soit son échelle : `76,438.5` pour BTC comme
 * `0.0000123456` pour un token à huit décimales. Un nombre fixe de décimales
 * écraserait l'un ou noierait l'autre.
 *
 * ⚠️ **À ne pas confondre avec `formatPrice` de `@syldel/hl-shared-types`**,
 * qui est un tout autre métier : celui-là pose un prix sur la grille de tick
 * d'Hyperliquid pour qu'un ordre soit accepté, et rendrait `76438.5` — sans
 * séparateur de milliers, puisqu'une virgule ferait refuser l'ordre. D'où le
 * suffixe ici : le nom dit pour qui la valeur est écrite. Un import de travers
 * ne compile de toute façon pas, le partagé exigeant un `szDecimals`.
 */
export function formatPriceForDisplay(value: number): string {
  return PRICE_FORMAT.format(value);
}

/**
 * Les côtés sur lesquels une stratégie peut tenir une position : ceux dont les
 * signaux sont activés, ou qui portent un latent actif. Un côté qui n'a rien
 * pour entrer n'a rien à dire, et afficher « Short 0 trade » pour une stratégie
 * purement longue laisserait croire à un côté short qui ne produit rien.
 *
 * Lu sur le **bloc** envoyé au backtest, et non plus sur les règles d'un document
 * de la bibliothèque : un bloc de paire peut entrer par un latent sans signal, et
 * un côté dont les signaux sont coupés ne décide pas.
 */
export function blockSides(
  strategy: Pick<IExchangeStrategy, 'long' | 'short'> | undefined | null,
): PositionSide[] {
  const canEnter = (side: IExchangeStrategy['long']) =>
    side?.signals?.enabled === true ||
    (side?.latent ?? []).some((entry) => entry.enabled !== false);

  const sides: PositionSide[] = [];
  if (canEnter(strategy?.long)) sides.push('LONG');
  if (canEnter(strategy?.short)) sides.push('SHORT');
  return sides;
}

/** Les ordres qu'un bloc pose, par sorte — voir `blockOrderKinds`. */
export interface BlockOrderKinds {
  limitEntries: boolean;
  stopLosses: boolean;
  takeProfits: boolean;
}

export const NO_ORDERS: BlockOrderKinds = {
  limitEntries: false,
  stopLosses: false,
  takeProfits: false,
};

/**
 * Les sortes d'ordres que le bloc pose — un latent actif, un stop ou une cible allumés. Le rapport
 * compte alors les entrées et les sorties de **chacune**, zéro compris : un stop qui ne s'est jamais
 * déclenché est une information.
 *
 * Par sorte, et non « pose des ordres » en bloc : mesuré le 2026-11-26 sur une paire à stop et à
 * cible sans latent, la modale affichait `Limit entries 0 0 0` — un zéro qui ne disait rien, puisque
 * le bloc n'en pose aucune.
 *
 * ⚠️ Pas la définition du bot (`placesOrders` dans `block-simulation.ts`), qui compte aussi une
 * protection éteinte : lui se demande s'il lui faut la grille du marché, ici on se demande si un
 * zéro dans le tableau est une information. Une protection éteinte ne se pose pas, et ses zéros ne
 * diraient rien.
 */
export function blockOrderKinds(
  strategy: Pick<IExchangeStrategy, 'long' | 'short'> | undefined | null,
): BlockOrderKinds {
  const sides = [strategy?.long, strategy?.short];
  const protections = sides.flatMap((side) =>
    (side?.protective ?? []).filter((entry) => entry.enabled !== false),
  );

  return {
    limitEntries: sides.some((side) =>
      (side?.latent ?? []).some((entry) => entry.enabled !== false),
    ),
    stopLosses: protections.some((entry) => entry.tpsl === 'sl'),
    takeProfits: protections.some((entry) => entry.tpsl === 'tp'),
  };
}

/** Les sorties sur signal, par leur cause (types partagés 0.50.0). */
const SIGNAL_EXIT_LABELS: Record<Exclude<BacktestExitCauseKind, 'protection'>, string> = {
  'exit-rule': 'exit rule',
  'entry-no-longer-true': 'entry ended',
  reversal: 'reversal',
};

/**
 * Le nom de chaque branche du `OR` de tête de la règle d'entrée d'un côté, dans l'ordre de la règle :
 * `null` pour une branche sans nom (`LogicalGroup.label`, types partagés 0.53.0 — une condition
 * seule n'en porte pas, on la nomme en la mettant dans un groupe). Absent pour un côté sans tête
 * `OR` : ses entrées n'ont pas de branches (`BacktestEntryCause.branches` vaut `null`).
 */
export type EntryBranchNames = Partial<Record<PositionSide, readonly (string | null)[]>>;

/**
 * Les noms se lisent dans la stratégie **envoyée avec la requête** qui a produit le rapport, jamais
 * dans la bibliothèque : le rapport ne porte que les places des branches, et un nom relu ailleurs
 * pourrait appartenir à une règle retouchée depuis.
 */
export function entryBranchNames(
  strategy: Pick<IExchangeStrategy, 'long' | 'short'> | undefined | null,
): EntryBranchNames {
  const rules = signalRulesOf(strategy);
  const names: EntryBranchNames = {};
  for (const [side, key] of [
    ['LONG', 'long'],
    ['SHORT', 'short'],
  ] as const) {
    const entry = rules[key]?.entry;
    if (entry?.type !== 'logical' || entry.operator !== 'OR') continue;
    names[side] = entry.conditions.map((branch) =>
      branch.type === 'logical' && typeof branch.label === 'string' && branch.label !== ''
        ? branch.label
        : null,
    );
  }
  return names;
}

/**
 * `[1]` → `Branch 2`, `[0, 2]` → `Branches 1 + 3` : la place dans le OR de tête, comptée depuis 1.
 * Une branche nommée se dit par son nom : `Breakout`, `Breakout + Branch 3`.
 *
 * Une place sans nom connu reste un numéro, y compris au-delà de la liste des noms : le numéro vient
 * du rapport et reste vrai, le nom n'est qu'un complément.
 */
function branchesLabel(branches: readonly number[], names: readonly (string | null)[]): string {
  // Une entrée sur une tête OR a toujours une branche vraie ; une liste vide trahirait une cause
  // incohérente, et se dit au lieu d'afficher « Branch » seul.
  if (branches.length === 0) return 'Signal entry, no branch true';
  const named = branches.map((index) => names[index] ?? null);
  if (named.every((name) => name === null)) {
    const numbers = branches.map((index) => index + 1);
    return numbers.length === 1 ? `Branch ${numbers[0]}` : `Branches ${numbers.join(' + ')}`;
  }
  return branches.map((index, at) => named[at] ?? `Branch ${index + 1}`).join(' + ');
}

/** `names` : ceux des branches du côté de cette entrée (`entryBranchNames`), s'il en a. */
export function entryLabel(
  cause: BacktestEntryCause,
  names: readonly (string | null)[] = [],
): string {
  if (cause.kind === 'latent') return `Limit entry #${cause.index + 1}`;
  return cause.branches === null ? 'Signal entry' : branchesLabel(cause.branches, names);
}

/**
 * Une sortie par sa cause : `exit rule`, `reversal`, `stop-loss #2`… Le numéro d'une protection est
 * sa place dans la liste de son côté, comme les journaux du bot (`LONG SL #1`).
 *
 * `held` quand la décision précède la sortie : `exitBehavior` a retenu une sortie décidée plus tôt (la
 * même chose que la note « held past an exit signal by the exit behaviour »).
 */
export function exitLabel(leg: BacktestExitLeg): string {
  const { cause } = leg;
  if (cause.kind === 'protection') return `${leg.reason} #${cause.index + 1}`;
  const label = SIGNAL_EXIT_LABELS[cause.kind];
  return cause.decidedAt < leg.time ? `${label}, held` : label;
}

/** Une sortie sur le signal de son côté, faite à la bougie qui l'a décidée : le cas courant. */
function isPlainExit(leg: BacktestExitLeg): boolean {
  return (
    (leg.cause.kind === 'exit-rule' || leg.cause.kind === 'entry-no-longer-true') &&
    leg.cause.decidedAt >= leg.time &&
    !leg.decidedByConvention
  );
}

/**
 * Comment une position est entrée et sortie, en une ligne : `Branch 2 · reversal`,
 * `Limit entry #1, 50% size · take-profit #1 50%, exit rule 50%`.
 *
 * Le rapport porte le genre de l'entrée et des sorties depuis les types partagés 0.38.0, et leur
 * **cause** depuis 0.50.0 (étape 3a de l'historique des trades) : quelle branche du OR de tête a fait
 * entrer, si la sortie vient de la règle de sortie, de la règle d'entrée qui a cessé d'être vraie,
 * d'un retournement ou de quelle protection. Les parts d'une sortie ne sont écrites que lorsqu'il y
 * en a plusieurs — une sortie unique prend toujours tout.
 *
 * `by convention` quand la simulation a tranché sans savoir : une bougie qui touchait le
 * stop et la cible, ou traversait deux latents (voir `backtestLimits`).
 *
 * `null` pour le cas courant — entrée sur signal d'une règle sans OR de tête, taille entière, sortie
 * sur le signal de son côté à la bougie qui l'a décidée, ou pas encore de sortie, rien de tranché par
 * convention. Mesuré à 360 px le 2026-11-26 : la colonne du trade fait 112 px, « Signal entry ·
 * signal exit » y prenait deux lignes, **sur chaque trade** d'une stratégie à signaux seuls, pour
 * répéter la même chose. La ligne ne paraît donc que lorsqu'elle distingue ce trade : une branche, un
 * retournement, une sortie retenue se distinguent ; « exit rule » contre « entry ended », non — une
 * stratégie a ou n'a pas de règle de sortie, et tous ses trades sortent de la même façon.
 */
export function positionHow(
  position: {
    entryCause: BacktestEntryCause;
    size: number;
    exits: readonly BacktestExitLeg[];
    decidedByConvention?: boolean;
  },
  branchNames: readonly (string | null)[] = [],
): string | null {
  const decided =
    position.decidedByConvention ?? position.exits.some((leg) => leg.decidedByConvention);

  const plain =
    position.entryCause.kind === 'signal' &&
    position.entryCause.branches === null &&
    position.size >= 1 &&
    position.exits.every(isPlainExit) &&
    position.exits.length <= 1 &&
    !decided;
  if (plain) return null;

  const entry =
    position.size < 1
      ? `${entryLabel(position.entryCause, branchNames)}, ${shareOf(position.size)} size`
      : entryLabel(position.entryCause, branchNames);

  const legs =
    position.exits.length === 1
      ? exitLabel(position.exits[0]!)
      : position.exits.map((leg) => `${exitLabel(leg)} ${shareOf(leg.fraction)}`).join(', ');

  return [entry, ...(legs ? [legs] : []), ...(decided ? ['by convention'] : [])].join(' · ');
}

/**
 * Sous ce nombre de trades, un groupe est montré **grisé** : son taux de réussite et son résultat
 * tiennent du hasard autant que de la branche. 30 est une **convention** — la taille d'échantillon
 * à partir de laquelle on admet couramment qu'une moyenne se lit —, pas une mesure faite sur ce bot.
 * Elle ne sert qu'à l'écran : le rapport rend le nombre de trades de chaque groupe, tel quel.
 */
export const ENTRY_GROUP_MIN_TRADES = 30;

export interface EntryGroupRow {
  /** Le même libellé que la ligne d'un trade : `Branch 2`, `Breakout + Branch 3`, `Limit entry #1`. */
  label: string;
  trades: number;
  winRatePercent: number;
  realizedNetPercent: number;
  /** Moins de `ENTRY_GROUP_MIN_TRADES` trades : trop peu pour distinguer la branche du hasard. */
  thin: boolean;
}

export interface EntryGroupTable {
  side: PositionSide;
  rows: EntryGroupRow[];
}

/**
 * Le bilan par cause d'entrée (`BacktestReport.byEntryCause`, types partagés 0.51.0), en une table
 * par côté, dans l'ordre du rapport.
 *
 * Un côté n'a sa table que s'il a **au moins deux groupes** : un seul groupe referait la colonne de
 * son côté dans le tableau du dessus, au chiffre près. C'est le cas d'une règle sans `OR` de tête et
 * sans latent — le cas courant —, et la section entière disparaît alors.
 *
 * Rien n'est recalculé ici : les comptes, le taux de réussite et le net sont ceux du bot.
 */
export function entryGroupTables(
  groups: readonly BacktestEntryGroup[],
  branchNames: EntryBranchNames = {},
): EntryGroupTable[] {
  const sides: PositionSide[] = ['LONG', 'SHORT'];
  return sides
    .map((side) => ({
      side,
      rows: groups
        .filter((group) => group.side === side)
        .map((group) => ({
          label: entryLabel(group.entry, branchNames[side]),
          trades: group.trades,
          winRatePercent: group.winRatePercent,
          realizedNetPercent: group.realizedNetPercent,
          thin: group.trades < ENTRY_GROUP_MIN_TRADES,
        })),
    }))
    .filter((table) => table.rows.length >= 2);
}

/** `0.5` → `50%`, `0.333…` → `33%` : une part, pas une mesure — l'entier suffit. */
function shareOf(fraction: number): string {
  return `${Math.round(fraction * 100)}%`;
}

/**
 * Pourquoi la mesure est plus courte que la période demandée, en trois phrases : combien a été mesuré,
 * jusqu'où remontent les bougies, ce que les règles demandent avant de pouvoir décider.
 */
export interface LateStartNote {
  measured: string;
  candles: string;
  warmup: string;
}

/**
 * `null` quand toute la période demandée est mesurée.
 *
 * La cause n'est pas affirmée : la limite des 5 000 bougies d'Hyperliquid et un marché listé depuis peu
 * donnent la même série trop courte, et le rapport ne les distingue pas (`BacktestLateStart`).
 */
export function lateStartNote(
  { from, to, lateStart }: Pick<BacktestReport, 'from' | 'to' | 'lateStart'>,
  locale: string,
): LateStartNote | null {
  if (!lateStart) return null;

  const { requestedFrom, firstCandle, warmupCandles } = lateStart;
  const nothing = from === null || to === null;
  return {
    measured: nothing
      ? 'Nothing could be measured over the period requested.'
      : `Measured over ${from === to ? 'one candle' : formatDuration(to - from)} of the ` +
        `${formatDuration(to - requestedFrom)} requested.`,
    candles:
      firstCandle === null
        ? 'No candle could be read on this interval.'
        : `On this interval, candles only go back to ${formatDate(firstCandle, 'MMM d, y, HH:mm', locale)}.`,
    warmup:
      `The rules need ${warmupCandles} candles before they can decide` +
      (nothing
        ? ', and there are not enough yet.'
        : ', so the measure starts after them. Buy and hold covers the same period.'),
  };
}

/**
 * Le même avertissement pour le bandeau, au-dessus des blocs : une ligne par stratégie écourtée, nommée
 * quand plusieurs sont affichées, puis les bougies une seule fois — elles viennent de la même réponse.
 * L'amorçage, propre à chaque stratégie, est dans son rapport.
 */
export function lateStartLines(
  results: readonly { name: string; report: BacktestReport }[],
  locale: string,
): string[] {
  const late = results.flatMap(({ name, report }) => {
    const note = lateStartNote(report, locale);
    return note ? [{ name, note }] : [];
  });
  if (late.length === 0) return [];

  return [
    ...late.map(({ name, note: { measured } }) =>
      results.length === 1
        ? measured
        : `${name}: ${measured.charAt(0).toLowerCase()}${measured.slice(1)}`,
    ),
    late[0]!.note.candles,
  ];
}

/**
 * La période mesurée, `null` si elle est vide. L'année n'apparaît que si la période en couvre deux : sur
 * un an, « Dec 31 → Dec 31 » ne disait pas laquelle était laquelle.
 */
export function measuredPeriod(
  { from, to }: Pick<BacktestReport, 'from' | 'to'>,
  locale: string,
): string | null {
  if (from === null || to === null) return null;

  const sameYear = new Date(from).getFullYear() === new Date(to).getFullYear();
  const format = sameYear ? 'MMM d, HH:mm' : 'MMM d, y, HH:mm';
  return `${formatDate(from, format, locale)} → ${formatDate(to, format, locale)}`;
}

/**
 * Sur quoi le rendement est mesuré, pour la ligne du bandeau : l'intervalle, les dates, le nombre de
 * bougies. Une paire en 4H s'ouvre sur une semaine, soit 43 bougies, et rien ne le disait.
 *
 * `interval` est celui de la requête qui a produit le rapport, jamais celui du sélecteur : pendant un
 * changement d'intervalle, le sélecteur est déjà passé au suivant.
 */
export function measuredSpan(
  report: Pick<BacktestReport, 'from' | 'to' | 'equity'>,
  interval: ChartInterval,
  locale: string,
): string[] {
  const candleInterval = candleIntervalOf(interval);
  const label = candleInterval ? INTERVAL_LABELS[candleInterval] : interval;
  const period = measuredPeriod(report, locale);
  if (period === null) return [label, 'nothing measured'];

  // Un point de courbe par bougie mesurée.
  const count = report.equity.length;
  return [label, period, `${formatNumber(count, locale)} ${count === 1 ? 'candle' : 'candles'}`];
}

/**
 * L'écart à l'achat-conservation, en points ; `null` sans référence.
 *
 * **La position encore ouverte compte**, parce que la référence est valorisée à la dernière bougie : ne
 * compter que les trades fermés compare deux instants. L'écart valait alors le résultat de cette position,
 * dans un sens ou dans l'autre (mesuré le 2026-12-31 sur `BTC` 3M/15m : −34,29 % pour −30,73 % avec elle).
 *
 * C'est le total de Freqtrade, « including left open trades » (`docs/backtesting.md`). TradingView ne
 * retranche l'achat-conservation que du « Net PnL », tout en demandant la même période des deux côtés
 * (« Strategy outperformance »). Les deux pages lues en brut le 2026-12-31.
 */
export function holdGap({ total, hold }: Pick<BacktestReport, 'total' | 'hold'>): number | null {
  if (!hold) return null;
  return total.realizedNetPercent + total.unrealizedNetPercent - hold.returnPercent;
}

/**
 * Ce que la simulation a compté et que les chiffres ne disent pas, à lire **avec** eux.
 *
 * Vide quand il n'y a rien à dire : une phrase « 0 trade decided by convention » sur chaque
 * rapport ne ferait que du bruit, et le tableau porte déjà les comptes d'entrées et de
 * sorties.
 */
export function simulationNotes(report: Pick<BacktestReport, 'total' | 'simulation'>): string[] {
  const notes: string[] = [];
  const decided = report.total.decidedByConvention;
  if (decided > 0) {
    notes.push(
      `${decided} ${decided === 1 ? 'trade was' : 'trades were'} decided by convention: a candle ` +
        'reached both a stop and a target, or crossed two limit orders, and the worst was ' +
        'assumed first. Their result depends on that assumption.',
    );
  }
  const blocked = report.simulation.blockedExits;
  if (blocked > 0) {
    notes.push(
      `${blocked} ${blocked === 1 ? 'position was' : 'positions were'} held past an exit ` +
        'signal by the exit behaviour, and closed later.',
    );
  }
  return notes;
}

export function statsOf(report: BacktestReport, side: PositionSide): BacktestStats {
  return side === 'LONG' ? report.long : report.short;
}

export interface EquityLine {
  id: 'total' | 'hold' | PositionSide;
  points: { time: number; value: number }[];
}

/**
 * Les courbes à tracer.
 *
 * Le total, toujours ; un côté en plus seulement quand les deux ont travaillé,
 * pour voir d'où vient le total sans doubler une courbe identique. Le total ne
 * manque plus depuis les types partagés 0.38.0 : la simulation tient une
 * position à la fois, comme le bot, et un long et un short ne se chevauchent
 * plus.
 *
 * **L'achat-conservation est toujours tracé**, en dernier. « Ne rien faire » est
 * la référence à battre, et une courbe qui monte seule à l'écran se lit comme un
 * succès même quand le cours qu'elle suit a fait mieux. Le rapport la porte
 * depuis les types partagés 0.33.0 : rien n'est calculé ici, pas même elle.
 */
export function equityLines(report: BacktestReport, sides: readonly PositionSide[]): EquityLine[] {
  const active = sides.filter((side) => isActive(report, side));
  const sideLine = (side: PositionSide): EquityLine => ({
    id: side,
    points: report.equity.map((p) => ({ time: p.time, value: side === 'LONG' ? p.long : p.short })),
  });

  const hold: EquityLine = {
    id: 'hold',
    points: report.equity.map((p) => ({ time: p.time, value: p.hold })),
  };

  const total: EquityLine = {
    id: 'total',
    points: report.equity.map((p) => ({ time: p.time, value: p.total })),
  };
  return active.length > 1 ? [total, ...active.map(sideLine), hold] : [total, hold];
}

function isActive(report: BacktestReport, side: PositionSide): boolean {
  return (
    statsOf(report, side).trades > 0 ||
    report.openPositions.some((p) => p.side === side) ||
    report.carriedIn.some((p) => p.side === side)
  );
}

/**
 * La plage à montrer sur le chart principal pour un trade touché dans la liste.
 *
 * Marge de chaque côté : la moitié de la durée du trade, au moins dix bougies —
 * le contexte d'entrée et de sortie compte autant que le trade lui-même. Une
 * position encore ouverte court jusqu'à la dernière bougie.
 */
export function tradeFocusRange(
  trade: { entryTime: number; exitTime: number | null },
  intervalMs: number,
  lastCandleTime: number,
): { from: number; to: number } {
  const end = trade.exitTime ?? lastCandleTime;
  const margin = Math.max((end - trade.entryTime) / 2, 10 * intervalMs);
  return { from: trade.entryTime - margin, to: Math.min(end + margin, lastCandleTime) };
}
