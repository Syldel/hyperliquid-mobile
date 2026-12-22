import { StoredDataError } from '@storage/stored-data-error';
import { CANDLE_INTERVALS, type CandleInterval } from '@syldel/hl-shared-types';
import { CHART_INTERVAL_PATTERN } from '@syldel/trading-shared-types';
import {
  liveEntries,
  readAccountState,
  readSyncState,
  withLocalRemoval as removeFromCollection,
  withLocalWrite as writeToCollection,
  type CollectionShape,
  type SyncedCollection,
  type SyncedEntry,
} from '@sync/synced-collection.util';
import { canonicalJson } from '@utils/canonical-json.util';
import type { ActiveIndicator } from '@shared/components/indicator-picker/models/indicator.model';
import {
  WATCHLIST_ITEM_SCHEMA_VERSION,
  type ExpressionRef,
  type StrategyRef,
  type WatchlistItem,
  type WatchlistItemFlat,
  type WatchlistItemV0,
  type WatchlistLayout,
} from '../models/watchlist-item.model';

/**
 * ============================================================================
 * 🗂️ LA WATCHLIST D'UN WALLET, TELLE QU'ELLE EST RANGÉE (2026-12-15)
 *
 * Étape 1 de `docs/watchlist/account-sync.md` : la watchlist reste sur
 * l'appareil, mais dans la forme que sa synchronisation avec le compte
 * demandera. Chaque chart garde, à côté de son contenu, la version du compte
 * sur laquelle il repose (`base`), le contenu de cette version
 * (`baseDocument`, dont la fusion aura besoin), ce qui reste à envoyer
 * (`pending`) et, depuis l'étape 5b, un conflit avec le compte qui attend le
 * choix de l'utilisateur (`conflict`). Tant qu'aucune synchronisation n'existe,
 * tout est à `base` 0 et en écriture attendue.
 *
 * L'enveloppe et les gestes locaux sont ceux de toute collection synchronisée
 * (`core/sync/synced-collection.util.ts`, extrait de la bibliothèque de
 * stratégies à l'étape 2) : `format`, `entries`, `account`, `journal`,
 * `journalReadAt`. Ce fichier n'en garde que ce qui est propre aux charts : la
 * paire pour identité, le contenu de référence, la lecture des documents.
 *
 * Fonctions pures : `WatchlistService` les applique à ce qu'il relit du
 * stockage. Une donnée illisible fait **lever**, jamais disparaître : l'écarter,
 * c'était l'effacer à la prochaine écriture sans que personne l'ait vue.
 * ============================================================================
 */

/**
 * Un champ d'un chart changé ici et ailleurs, différemment. Ses deux valeurs ne s'y rangent pas :
 * celle d'ici est dans `document`, celle du compte dans `baseDocument`.
 */
export type ConflictField =
  | { element: 'interval' }
  | { element: 'indicator'; id: string; field: 'settings' | 'visible' }
  | { element: 'strategy'; id: string }
  | { element: 'expression'; id: string };

export interface WatchlistEntry extends SyncedEntry<WatchlistItem> {
  /**
   * Le contenu de la version `base`, tel que le compte le range : ce qui permettra de dire quel côté
   * a changé quoi au moment de fusionner. `null` quand `base` vaut 0.
   */
  baseDocument: WatchlistItem | null;
  /**
   * Un conflit avec le compte qui attend le choix de l'utilisateur, `null` sinon (étape 5b).
   *
   * Le même champ a changé ici et ailleurs, différemment : la fusion ne choisit pas, et ce chart
   * n'est pas envoyé tant que l'utilisateur n'a pas dit lequel garder. Il repose déjà sur la version
   * du compte (`base`, `baseDocument`) et montre ce qui a été fait ici ; `fields` nomme les champs
   * que la fusion n'a pas tranchés, et eux seuls. Un geste peut en régler un avant le choix : ce qui
   * attend encore se lit par `chartConflictsOf`.
   *
   * Depuis le 2026-12-22. L'entrée rangeait avant la version commune d'avant le conflit, et la fusion
   * était refaite à chaque lecture : un indicateur arrivé du compte, puis retiré ici pendant
   * l'attente, revenait en gardant le compte ; masqué, il devenait un conflit de plus.
   */
  conflict: { fields: ConflictField[] } | null;
}

/** La watchlist d'un wallet, telle qu'elle est rangée. */
export interface WalletWatchlist extends SyncedCollection<WatchlistEntry> {
  format: typeof WALLET_WATCHLIST_FORMAT;
}

/** Un chart s'identifie par sa paire, et garde le contenu de la version sur laquelle il repose. */
export const WATCHLIST_SHAPE: CollectionShape<WatchlistItem, WatchlistEntry> = {
  idOf: (item) => item.coin,
  entry: (document, base, pending, baseContent) => ({
    document,
    base,
    baseDocument: baseContent,
    pending,
    conflict: null,
  }),
};

/**
 * 4 depuis l'étape 5b (2026-12-17) : une entrée peut porter un conflit qui attend un choix
 * (`WatchlistEntry.conflict`). Un build qui ne le connaît pas le perdrait en relisant, et enverrait
 * alors la version d'ici sans que personne l'ait choisie : il doit refuser, d'où le format.
 *
 * Les formats d'avant se lisent toujours, sans rien écrire pendant la lecture :
 *
 * - **1**, avant le 2026-12-15 : la liste nue des éléments (`WatchlistItemV0`) ;
 * - **2**, de l'étape 1 à l'étape 5a : l'enveloppe actuelle, avec des documents aux listes à plat
 *   (`WatchlistItemFlat`) ;
 * - **3**, de l'étape 5a à l'étape 5b : la forme actuelle, sans conflit possible.
 *
 * Aucun d'eux n'a jamais rien envoyé au compte : leur conversion ne touche qu'à l'appareil.
 */
export const WALLET_WATCHLIST_FORMAT = 4;

/** Le format de l'étape 5a : des documents dans la forme actuelle, sans conflit. */
const LAYOUT_FORMAT = 3;

/**
 * Ce qu'un geste sur un chart peut changer : l'intervalle, et chacune des trois listes de sa
 * configuration. La paire et la date d'ajout, jamais.
 */
export type WatchlistItemChanges = Partial<Pick<WatchlistItem, 'interval'> & WatchlistLayout>;

export function emptyWalletWatchlist(): WalletWatchlist {
  return {
    format: WALLET_WATCHLIST_FORMAT,
    entries: [],
    account: null,
    journal: [],
    journalReadAt: 0,
  };
}

/**
 * `true` si ce document vient d'un build plus récent : il ne s'interprète ni ne se réécrit ici.
 *
 * Deux signes : une version de forme supérieure, ou un intervalle que ce build ne sait pas
 * afficher. Le contrat admet tout intervalle bien formé (`CHART_INTERVAL_PATTERN`) ; celui-ci ne
 * peut venir que d'un build qui en connaît plus. L'ouvrir sur un autre intervalle puis l'enregistrer
 * l'aurait remplacé sans que personne l'ait choisi.
 */
export function isNewerThanThisBuild(item: WatchlistItem): boolean {
  return (
    item.schemaVersion > WATCHLIST_ITEM_SCHEMA_VERSION || !CANDLE_INTERVALS.includes(item.interval)
  );
}

/**
 * La watchlist rangée pour un wallet, dans la forme courante.
 *
 * - **absente** : vide ;
 * - **une liste** (le format 1, avant le 2026-12-15) : chaque élément devient un document
 *   `WATCHLIST_ITEM_SCHEMA_VERSION`, en écriture attendue sur un compte pas encore rejoint. La
 *   conversion est déterministe (`updatedAt` prend `addedAt`, la seule date connue) : rien n'est
 *   écrit pendant la lecture, la forme courante n'atteint le stockage qu'à la prochaine écriture. Un
 *   élément qui porte encore une copie de sa stratégie (`activeStrategy`) fait lever : il se reprend
 *   d'abord par `migrateLegacyWatchlistStrategies`, qui range la copie dans la bibliothèque ;
 * - **le format 2** : chaque document range ses trois listes dans `layout`, rien d'autre ne change
 *   — ni la version du compte, ni ce qui reste à envoyer. Même règle : rien n'est écrit pendant la
 *   lecture ;
 * - **le format 3** : relu tel quel, sans conflit ;
 * - **le format 4** : relu tel quel ;
 * - **un format plus récent** : lève, sans rien réécrire. Le lire à moitié puis l'écrire perdrait
 *   ce que ce build ne connaît pas.
 */
export function readWalletWatchlist(raw: unknown): WalletWatchlist {
  if (raw === undefined || raw === null) return emptyWalletWatchlist();

  if (Array.isArray(raw)) {
    return withOneChartPerPair({
      ...emptyWalletWatchlist(),
      entries: raw.map((stored, index) => ({
        document: fromV0(stored, index),
        base: 0,
        baseDocument: null,
        pending: 'write' as const,
        conflict: null,
      })),
    });
  }

  if (
    isRecord(raw) &&
    typeof raw['format'] === 'number' &&
    raw['format'] > WALLET_WATCHLIST_FORMAT
  ) {
    throw new StoredDataError(
      `The watchlist was saved by a newer version of the app (format ${raw['format']}): ` +
        'this build cannot read it, and left it untouched. Update the app.',
    );
  }

  const readDocumentOf =
    isRecord(raw) && (raw['format'] === WALLET_WATCHLIST_FORMAT || raw['format'] === LAYOUT_FORMAT)
      ? readDocument
      : isRecord(raw) && raw['format'] === FLAT_FORMAT
        ? fromFlat
        : null;
  if (readDocumentOf === null || !isRecord(raw) || !Array.isArray(raw['entries'])) {
    throw new StoredDataError(
      'The watchlist is stored in a format this build cannot read: it was left untouched.',
    );
  }

  const entries = raw['entries'].map((stored, index) => readEntry(stored, index, readDocumentOf));
  return withOneChartPerPair({
    format: WALLET_WATCHLIST_FORMAT,
    entries,
    ...readAccountState(
      raw,
      () =>
        new StoredDataError(
          'The watchlist names its account in a form this build cannot read: it was left untouched.',
        ),
    ),
  });
}

/** Les charts à montrer : tout sauf les suppressions pas encore prises par le compte. */
export function liveItems(watchlist: WalletWatchlist): WatchlistItem[] {
  return liveEntries(watchlist).map((entry) => entry.document);
}

/**
 * Ajoute une paire. Déjà là : rien ne change, l'intervalle d'origine compris. Retirée mais pas encore
 * prise par le compte : la même entrée revit, **vierge** — la configuration d'avant n'est pas
 * restaurée (décidé le 2026-12-15).
 */
export function withLocalAdd(
  watchlist: WalletWatchlist,
  coin: string,
  interval: CandleInterval,
  now: number,
): WalletWatchlist {
  if (liveItems(watchlist).some((item) => item.coin === coin)) return watchlist;

  return withLocalWrite(watchlist, {
    coin,
    interval,
    addedAt: now,
    updatedAt: now,
    schemaVersion: WATCHLIST_ITEM_SCHEMA_VERSION,
    layout: { activeIndicators: [], strategyRefs: [], expressionRefs: [] },
  });
}

/**
 * Applique un geste à un chart. Une paire absente ne change rien. Un geste qui ne change rien ne
 * réécrit rien : il ne doit pas faire partir un envoi de plus vers le compte.
 *
 * @throws sur un chart venu d'un build plus récent, que ce build ne réécrit pas.
 */
export function withLocalChange(
  watchlist: WalletWatchlist,
  coin: string,
  changes: WatchlistItemChanges,
  now: number,
): WalletWatchlist {
  const current = liveItems(watchlist).find((item) => item.coin === coin);
  if (!current) return watchlist;
  // Le réécrire perdrait ce que ce build ne connaît pas.
  refuseNewer(current);

  // Un champ passé `undefined` ne vide rien : il n'est simplement pas changé.
  const { interval, ...lists } = Object.fromEntries(
    Object.entries(changes).filter(([, value]) => value !== undefined),
  ) as WatchlistItemChanges;
  const next: WatchlistItem = {
    ...current,
    ...(interval !== undefined ? { interval } : {}),
    layout: { ...current.layout, ...lists },
  };
  if (canonicalJson(next) === canonicalJson(current)) return watchlist;

  return withLocalWrite(watchlist, { ...next, updatedAt: now });
}

/**
 * Retire une paire. Jamais rangée sur le compte (`base` 0) : elle disparaît, il n'y a rien à lui
 * dire. Sinon elle devient une suppression en attente, cachée des écrans, comme une stratégie.
 *
 * Retirer un chart en conflit tranche le conflit : c'est la suppression qui part. Le garder ferait
 * revivre ce conflit si la paire était rajoutée avant l'envoi.
 */
export function withLocalRemoval(watchlist: WalletWatchlist, coin: string): WalletWatchlist {
  const removed = removeFromCollection(watchlist, coin, WATCHLIST_SHAPE);
  if (!removed.entries.some((entry) => entry.document.coin === coin && entry.conflict !== null)) {
    return removed;
  }
  return {
    ...removed,
    entries: removed.entries.map((entry) =>
      entry.document.coin === coin ? { ...entry, conflict: null } : entry,
    ),
  };
}

/**
 * Écrit un document : il remplace celui de la même paire, ou s'ajoute à la fin, et devient une
 * écriture en attente sur la même `base`. Une suppression en attente revit ainsi.
 *
 * Ne protège pas lui-même un document plus récent : ses deux appelants l'ont fait. `withLocalAdd`
 * n'écrit que sur une paire absente ou retirée — une suppression n'a plus de contenu à protéger —,
 * et `withLocalChange` refuse avant. Un second contrôle ici ne serait jamais atteint, donc jamais
 * éprouvé.
 */
function withLocalWrite(watchlist: WalletWatchlist, document: WatchlistItem): WalletWatchlist {
  return writeToCollection(watchlist, document, WATCHLIST_SHAPE);
}

/**
 * La paire est l'identité d'un chart : deux entrées pour la même paire ne savent pas laquelle fait
 * foi. Jamais produit par l'app — `add` a toujours refusé un doublon, vérifié dans l'historique
 * jusqu'à sa première version —, donc refusé en le nommant plutôt que réglé en silence.
 */
function withOneChartPerPair(watchlist: WalletWatchlist): WalletWatchlist {
  const seen = new Set<string>();
  for (const { document } of watchlist.entries) {
    if (seen.has(document.coin)) {
      throw new StoredDataError(
        `The watchlist holds two charts for ${document.coin}: it was left untouched.`,
      );
    }
    seen.add(document.coin);
  }
  return watchlist;
}

function refuseNewer(item: WatchlistItem): void {
  if (isNewerThanThisBuild(item)) {
    throw new StoredDataError(
      `The ${item.coin} chart was saved by a newer version of the app: this build does not rewrite it.`,
    );
  }
}

/** Le format 2 : l'enveloppe actuelle, des documents aux listes à plat. Lu, jamais plus écrit. */
const FLAT_FORMAT = 2;

const V0_FIELDS: ReadonlySet<string> = new Set([
  'coin',
  'interval',
  'addedAt',
  'activeIndicators',
  'strategyRefs',
  'expressionRefs',
]);

/**
 * Un élément du format 1. Les champs qu'il a portés, relevés dans l'historique git du modèle le
 * 2026-12-15, sont ceux de `V0_FIELDS` plus `activeStrategy` : un autre champ est refusé en le
 * nommant, plutôt qu'écarté sans que personne l'ait vu.
 */
function fromV0(raw: unknown, index: number): WatchlistItem {
  if (!isRecord(raw)) throw failAt(index)('it is not an object');
  if ('activeStrategy' in raw) {
    throw new StoredDataError(
      `Watchlist entry ${index + 1} still carries a copy of its strategy: ` +
        'migrateLegacyWatchlistStrategies must move it to the library first.',
    );
  }
  const unknown = Object.keys(raw).filter((field) => !V0_FIELDS.has(field));
  if (unknown.length > 0) throw failAt(index)(`unknown field "${unknown.join('", "')}"`);

  const fail = failAt(index);
  readEnvelope(raw, fail, 'known');
  const item = raw as unknown as WatchlistItemV0;
  return {
    coin: item.coin,
    interval: item.interval,
    addedAt: item.addedAt,
    updatedAt: item.addedAt,
    schemaVersion: WATCHLIST_ITEM_SCHEMA_VERSION,
    layout: {
      activeIndicators: readList<ActiveIndicator>(raw, 'activeIndicators', fail, true),
      strategyRefs: readList<StrategyRef>(raw, 'strategyRefs', fail, true),
      expressionRefs: readList<ExpressionRef>(raw, 'expressionRefs', fail, true),
    },
  };
}

function readEntry(
  raw: unknown,
  index: number,
  readDocumentOf: (raw: unknown, index: number) => WatchlistItem,
): WatchlistEntry {
  const entry = isRecord(raw) ? raw : {};
  const document = readDocumentOf(entry['document'], index);
  const state = readSyncState(entry);
  const baseDocument =
    entry['baseDocument'] === null || entry['baseDocument'] === undefined
      ? null
      : readDocumentOf(entry['baseDocument'], index);
  // Seul le format 4 en écrit ; plus ancien, il n'y en a jamais.
  const conflict = readConflict(entry['conflict']);

  // Le contenu de référence est celui de la version `base` : il n'existe qu'à partir de la 1. Un
  // conflit n'attend que sur une écriture qui repose sur une version du compte.
  if (
    state === null ||
    (state.base === 0) !== (baseDocument === null) ||
    conflict === undefined ||
    (conflict !== null && (state.pending !== 'write' || baseDocument === null))
  ) {
    throw unreadableState(index, document);
  }
  return { document, ...state, baseDocument, conflict };
}

/**
 * Le conflit rangé avec une entrée : `null` s'il n'y en a pas, `undefined` s'il ne se lit pas. Un
 * champ que ce build ne connaît pas rend le tout illisible : l'ignorer ferait envoyer sa valeur
 * d'ici sans que personne l'ait choisie.
 */
function readConflict(raw: unknown): WatchlistEntry['conflict'] | undefined {
  if (raw === undefined || raw === null) return null;
  const fields = isRecord(raw) ? raw['fields'] : undefined;
  if (!Array.isArray(fields) || fields.length === 0 || !fields.every(isConflictField)) {
    return undefined;
  }
  return { fields };
}

function isConflictField(raw: unknown): raw is ConflictField {
  if (!isRecord(raw)) return false;
  switch (raw['element']) {
    case 'interval':
      return true;
    case 'indicator':
      return (
        typeof raw['id'] === 'string' && (raw['field'] === 'settings' || raw['field'] === 'visible')
      );
    case 'strategy':
    case 'expression':
      return typeof raw['id'] === 'string';
    default:
      return false;
  }
}

function unreadableState(index: number, document: WatchlistItem): StoredDataError {
  return new StoredDataError(
    `Watchlist entry ${index + 1} (${document.coin}) carries an unreadable sync state: ` +
      'the watchlist was left untouched.',
  );
}

/** Un document du format 3, rangé à la position `index` de la watchlist. */
function readDocument(raw: unknown, index: number): WatchlistItem {
  return readCurrentDocument(raw, failAt(index));
}

/**
 * Un document dans la forme courante, rangé ici ou rendu par le compte : `fail` dit d'où il vient
 * quand il ne se lit pas.
 *
 * L'enveloppe — paire, intervalle, date d'ajout, version de forme — se lit toujours : c'est elle qui
 * fait afficher la carte. Le contenu ne se lit que si ce build en connaît la forme et l'intervalle ;
 * un document plus récent est gardé tel quel, sans être interprété.
 */
export function readCurrentDocument(raw: unknown, fail: Fail): WatchlistItem {
  if (!isRecord(raw)) throw fail('it is not an object');
  readEnvelope(raw, fail, 'well-formed');
  readSchemaVersion(raw, fail);
  if (isNewerThanThisBuild(raw as unknown as WatchlistItem)) {
    return raw as unknown as WatchlistItem;
  }

  readUpdatedAt(raw, fail);
  const layout = raw['layout'];
  if (!isRecord(layout)) throw fail('"layout" is not an object');
  readList(layout, 'activeIndicators', fail, false);
  readList(layout, 'strategyRefs', fail, false);
  readList(layout, 'expressionRefs', fail, false);
  return raw as unknown as WatchlistItem;
}

/**
 * Un document du format 2, ses trois listes rangées à plat, mis dans la forme courante. Ce format
 * n'a existé que sous la version 1 : une autre version n'a pu être écrite par aucun build, et se
 * refuse au lieu d'être devinée.
 */
function fromFlat(raw: unknown, index: number): WatchlistItem {
  const fail = failAt(index);
  if (!isRecord(raw)) throw fail('it is not an object');
  readEnvelope(raw, fail, 'known');
  if (readSchemaVersion(raw, fail) !== WATCHLIST_ITEM_SCHEMA_VERSION) {
    throw fail('format 2 only ever held version 1 documents');
  }
  readUpdatedAt(raw, fail);
  const flat = raw as unknown as WatchlistItemFlat;
  return {
    coin: flat.coin,
    interval: flat.interval,
    addedAt: flat.addedAt,
    updatedAt: flat.updatedAt,
    schemaVersion: flat.schemaVersion,
    layout: {
      activeIndicators: readList<ActiveIndicator>(raw, 'activeIndicators', fail, false),
      strategyRefs: readList<StrategyRef>(raw, 'strategyRefs', fail, false),
      expressionRefs: readList<ExpressionRef>(raw, 'expressionRefs', fail, false),
    },
  };
}

/**
 * La paire, l'intervalle et la date d'ajout. Les formats 1 et 2 n'ont été écrits que par des builds
 * qui ne connaissaient que les intervalles d'aujourd'hui (`known`) : un autre y est une donnée
 * abîmée. Le format 3 peut garder un chart venu du compte, écrit par un build plus récent : un
 * intervalle bien formé selon le contrat y est gardé, même inconnu ici (`well-formed`).
 */
function readEnvelope(
  raw: Record<string, unknown>,
  fail: Fail,
  intervals: 'known' | 'well-formed',
): void {
  const { coin, interval, addedAt } = raw;
  if (typeof coin !== 'string' || coin.trim() === '') throw fail('it names no pair');
  const accepted =
    CANDLE_INTERVALS.includes(interval as CandleInterval) ||
    (intervals === 'well-formed' &&
      typeof interval === 'string' &&
      CHART_INTERVAL_PATTERN.test(interval));
  if (!accepted) {
    throw fail(`"${String(interval)}" is not a candle interval`);
  }
  if (typeof addedAt !== 'number' || !Number.isFinite(addedAt)) {
    throw fail('it has no valid addedAt');
  }
}

function readSchemaVersion(raw: Record<string, unknown>, fail: Fail): number {
  const { schemaVersion } = raw;
  if (
    typeof schemaVersion !== 'number' ||
    !Number.isSafeInteger(schemaVersion) ||
    schemaVersion < 1
  ) {
    throw fail('it has no valid schemaVersion');
  }
  return schemaVersion;
}

function readUpdatedAt(raw: Record<string, unknown>, fail: Fail): void {
  const { updatedAt } = raw;
  if (typeof updatedAt !== 'number' || !Number.isFinite(updatedAt)) {
    throw fail('it has no valid updatedAt');
  }
}

function readList<T>(
  raw: Record<string, unknown>,
  field: string,
  fail: Fail,
  optional: boolean,
): T[] {
  const value = raw[field];
  if (value === undefined && optional) return [];
  if (!Array.isArray(value)) throw fail(`"${field}" is not a list`);
  return value as T[];
}

/** Ce qu'un document illisible fait lever : la raison, et d'où il vient. */
export type Fail = (reason: string) => Error;

/** Un document de la watchlist rangée, à la position `index`. */
function failAt(index: number): Fail {
  return (reason) =>
    new StoredDataError(
      `Watchlist entry ${index + 1} cannot be read (${reason}): the watchlist was left untouched.`,
    );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
