import { StoredDataError } from '@storage/stored-data-error';
import { CANDLE_INTERVALS, type CandleInterval } from '@syldel/hl-shared-types';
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
  type WatchlistItemV0,
} from '../models/watchlist-item.model';

/**
 * ============================================================================
 * 🗂️ LA WATCHLIST D'UN WALLET, TELLE QU'ELLE EST RANGÉE (2026-12-15)
 *
 * Étape 1 de `docs/watchlist/account-sync.md` : la watchlist reste sur
 * l'appareil, mais dans la forme que sa synchronisation avec le compte
 * demandera. Chaque chart garde, à côté de son contenu, la version du compte
 * sur laquelle il repose (`base`), le contenu de cette version
 * (`baseDocument`, dont la fusion aura besoin) et ce qui reste à envoyer
 * (`pending`). Tant qu'aucune synchronisation n'existe, tout est à `base` 0 et
 * en écriture attendue.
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

export interface WatchlistEntry extends SyncedEntry<WatchlistItem> {
  /**
   * Le contenu de la version `base`, tel que le compte le range : ce qui permettra de dire quel côté
   * a changé quoi au moment de fusionner. `null` quand `base` vaut 0.
   */
  baseDocument: WatchlistItem | null;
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
  }),
};

/**
 * 2 depuis le 2026-12-15. Le format 1 était la liste nue des éléments (`WatchlistItemV0`) ; il se lit
 * toujours, chaque élément devenant une écriture en attente sur un compte pas encore rejoint.
 */
export const WALLET_WATCHLIST_FORMAT = 2;

/** Ce qu'un geste sur un chart peut changer. La paire et la date d'ajout, jamais. */
export type WatchlistItemChanges = Partial<
  Pick<WatchlistItem, 'interval' | 'activeIndicators' | 'strategyRefs' | 'expressionRefs'>
>;

export function emptyWalletWatchlist(): WalletWatchlist {
  return {
    format: WALLET_WATCHLIST_FORMAT,
    entries: [],
    account: null,
    journal: [],
    journalReadAt: 0,
  };
}

/** `true` si ce document vient d'un build plus récent : il ne s'interprète ni ne se réécrit ici. */
export function isNewerThanThisBuild(item: WatchlistItem): boolean {
  return item.schemaVersion > WATCHLIST_ITEM_SCHEMA_VERSION;
}

/**
 * La watchlist rangée pour un wallet, dans la forme courante.
 *
 * - **absente** : vide ;
 * - **une liste** (le format 1, avant le 2026-12-15) : chaque élément devient un document
 *   `WATCHLIST_ITEM_SCHEMA_VERSION`, en écriture attendue sur un compte pas encore rejoint. La
 *   conversion est déterministe (`updatedAt` prend `addedAt`, la seule date connue) : rien n'est
 *   écrit pendant la lecture, la forme 2 n'atteint le stockage qu'à la prochaine écriture. Un élément
 *   qui porte encore une copie de sa stratégie (`activeStrategy`) fait lever : il se reprend d'abord
 *   par `migrateLegacyWatchlistStrategies`, qui range la copie dans la bibliothèque ;
 * - **le format 2** : relu tel quel ;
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

  if (
    !isRecord(raw) ||
    raw['format'] !== WALLET_WATCHLIST_FORMAT ||
    !Array.isArray(raw['entries'])
  ) {
    throw new StoredDataError(
      'The watchlist is stored in a format this build cannot read: it was left untouched.',
    );
  }

  const entries = raw['entries'].map((stored, index) => readEntry(stored, index));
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
    activeIndicators: [],
    strategyRefs: [],
    expressionRefs: [],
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
  const defined = Object.fromEntries(
    Object.entries(changes).filter(([, value]) => value !== undefined),
  ) as WatchlistItemChanges;
  const next: WatchlistItem = { ...current, ...defined };
  if (canonicalJson(next) === canonicalJson(current)) return watchlist;

  return withLocalWrite(watchlist, { ...next, updatedAt: now });
}

/**
 * Retire une paire. Jamais rangée sur le compte (`base` 0) : elle disparaît, il n'y a rien à lui
 * dire. Sinon elle devient une suppression en attente, cachée des écrans, comme une stratégie.
 */
export function withLocalRemoval(watchlist: WalletWatchlist, coin: string): WalletWatchlist {
  return removeFromCollection(watchlist, coin, WATCHLIST_SHAPE);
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
  if (!isRecord(raw)) throw unreadable(index, 'it is not an object');
  if ('activeStrategy' in raw) {
    throw new StoredDataError(
      `Watchlist entry ${index + 1} still carries a copy of its strategy: ` +
        'migrateLegacyWatchlistStrategies must move it to the library first.',
    );
  }
  const unknown = Object.keys(raw).filter((field) => !V0_FIELDS.has(field));
  if (unknown.length > 0) throw unreadable(index, `unknown field "${unknown.join('", "')}"`);

  readEnvelope(raw, index);
  const item = raw as unknown as WatchlistItemV0;
  return {
    coin: item.coin,
    interval: item.interval,
    addedAt: item.addedAt,
    updatedAt: item.addedAt,
    schemaVersion: WATCHLIST_ITEM_SCHEMA_VERSION,
    activeIndicators: readList<ActiveIndicator>(raw, 'activeIndicators', index, true),
    strategyRefs: readList<StrategyRef>(raw, 'strategyRefs', index, true),
    expressionRefs: readList<ExpressionRef>(raw, 'expressionRefs', index, true),
  };
}

function readEntry(raw: unknown, index: number): WatchlistEntry {
  const entry = isRecord(raw) ? raw : {};
  const document = readDocument(entry['document'], index);
  const state = readSyncState(entry);
  const baseDocument =
    entry['baseDocument'] === null || entry['baseDocument'] === undefined
      ? null
      : readDocument(entry['baseDocument'], index);

  // Le contenu de référence est celui de la version `base` : il n'existe qu'à partir de la 1.
  if (state === null || (state.base === 0) !== (baseDocument === null)) {
    throw new StoredDataError(
      `Watchlist entry ${index + 1} (${document.coin}) carries an unreadable sync state: ` +
        'the watchlist was left untouched.',
    );
  }
  return { document, ...state, baseDocument };
}

/**
 * Un document du format 2. L'enveloppe — paire, intervalle, date d'ajout, version de forme — se lit
 * toujours : c'est elle qui fait afficher la carte. Le contenu ne se lit que si ce build en connaît
 * la forme ; un document plus récent est gardé tel quel, sans être interprété.
 */
function readDocument(raw: unknown, index: number): WatchlistItem {
  if (!isRecord(raw)) throw unreadable(index, 'it is not an object');
  readEnvelope(raw, index);

  const { schemaVersion, updatedAt } = raw;
  if (
    typeof schemaVersion !== 'number' ||
    !Number.isSafeInteger(schemaVersion) ||
    schemaVersion < 1
  ) {
    throw unreadable(index, 'it has no valid schemaVersion');
  }
  if (schemaVersion > WATCHLIST_ITEM_SCHEMA_VERSION) return raw as unknown as WatchlistItem;

  if (typeof updatedAt !== 'number' || !Number.isFinite(updatedAt)) {
    throw unreadable(index, 'it has no valid updatedAt');
  }
  readList(raw, 'activeIndicators', index, false);
  readList(raw, 'strategyRefs', index, false);
  readList(raw, 'expressionRefs', index, false);
  return raw as unknown as WatchlistItem;
}

function readEnvelope(raw: Record<string, unknown>, index: number): void {
  const { coin, interval, addedAt } = raw;
  if (typeof coin !== 'string' || coin.trim() === '') throw unreadable(index, 'it names no pair');
  if (!CANDLE_INTERVALS.includes(interval as CandleInterval)) {
    throw unreadable(index, `"${String(interval)}" is not a candle interval`);
  }
  if (typeof addedAt !== 'number' || !Number.isFinite(addedAt)) {
    throw unreadable(index, 'it has no valid addedAt');
  }
}

function readList<T>(
  raw: Record<string, unknown>,
  field: string,
  index: number,
  optional: boolean,
): T[] {
  const value = raw[field];
  if (value === undefined && optional) return [];
  if (!Array.isArray(value)) throw unreadable(index, `"${field}" is not a list`);
  return value as T[];
}

function unreadable(index: number, reason: string): Error {
  return new StoredDataError(
    `Watchlist entry ${index + 1} cannot be read (${reason}): the watchlist was left untouched.`,
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
