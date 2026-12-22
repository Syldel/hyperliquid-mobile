import { StoredDataError } from '@storage/stored-data-error';
import type { ChartLayoutRecord } from '@syldel/trading-shared-types';
import {
  syncFailureOf,
  type AccountRefusals,
  type CollectionRules,
  type Settled,
  type SyncFailure,
} from '@sync/sync-pass.util';
import { withJournal, type SyncEvent } from '@sync/synced-collection.util';
import { canonicalJson } from '@utils/canonical-json.util';
import type { WatchlistItem, WatchlistLayout } from '../models/watchlist-item.model';
import {
  conflictFieldOf,
  conflictOn,
  conflictsAmong,
  describeMergeNote,
  mergeChart,
  withAccountValue,
  type ChartConflict,
  type ChartSide,
} from './chart-merge.util';
import {
  isNewerThanThisBuild,
  readCurrentDocument,
  WATCHLIST_SHAPE,
  type WalletWatchlist,
  type WatchlistEntry,
} from './watchlist-store.util';

/**
 * ============================================================================
 * 🔄 LES RÈGLES D'UN CHART POUR LA SYNCHRONISATION (étape 5b, 2026-12-17)
 *
 * Le passage est commun aux collections synchronisées (`core/sync/`) ; ce
 * fichier lui dit ce qui est propre aux charts de la watchlist :
 *
 * - **la paire est l'identité**, sur le compte comme ici ;
 * - **un désaccord se fusionne** (`chart-merge.util.ts`) au lieu de garder une
 *   copie comme une stratégie : il ne peut pas y avoir de second BTC ;
 * - **un vrai conflit attend l'utilisateur**, comme dans git : le même champ
 *   changé des deux côtés, différemment. Le chart garde ce qui a été fait ici,
 *   n'est pas envoyé, et part quand l'utilisateur a dit quel côté garder
 *   (`resolveChartConflict`) ;
 * - **la première jonction** se fait seule, sauf quand une même paire diffère
 *   des deux côtés : un choix par paire, celle du compte par défaut.
 *
 * Ce qu'un build ne sait pas lire — un chart d'un build plus récent — ne se
 * fusionne jamais : le compte le garde, et le journal le dit.
 *
 * Depuis l'étape 5d, **un chart ouvert n'est jamais écrit par un passage**
 * (`keepOpenCharts`) : la page réécrit ses listes entières à chaque geste, et
 * effacerait ce qui serait arrivé entre-temps.
 *
 * Voir `docs/watchlist/account-sync.md`. Fonctions pures.
 * ============================================================================
 */

/** Un chart tel que le compte le rend (`GET /charts`), trace de suppression comprise. */
export type ChartRecord = ChartLayoutRecord<WatchlistLayout>;

/**
 * Le chart qu'une fiche du compte range, sans ce que le compte écrit pour lui-même, et lu comme un
 * chart rangé ici. Le compte ne contrôle que l'enveloppe ; la configuration, il la range sans la
 * lire. Un chart illisible fait donc lever en nommant sa paire : le passage s'arrête, et rien n'est
 * écrit ici.
 */
export function documentOfRecord(record: ChartRecord): WatchlistItem {
  const { version: _version, storedAt: _storedAt, deletedAt: _deletedAt, ...document } = record;
  return readCurrentDocument(
    document,
    (reason) =>
      new StoredDataError(
        `The ${record.coin} chart on the account cannot be read (${reason}): nothing was changed here.`,
      ),
  );
}

/** Les codes des refus du compte (`chart-layout-errors.ts` de `nest-mongo-user`) ; l'app lit le code, jamais le texte. */
export const CHART_REFUSALS: AccountRefusals = {
  full: { code: 'CHART_LAYOUTS_FULL', fallback: 'The account holds too many charts.' },
  rejected: { code: 'INVALID_CHART_LAYOUT', fallback: 'The account refused the chart.' },
};

export function chartFailureOf(error: unknown): SyncFailure<ChartRecord> {
  return syncFailureOf(error, CHART_REFUSALS);
}

/**
 * Même chart à la lecture : l'intervalle et la configuration. Les dates n'y sont pas — deux appareils
 * qui font le même geste n'ont pas fait deux charts différents. Un chart d'un build plus récent se
 * compare entier, dates exceptées : ce build ne sait pas ce qui y compte.
 */
export function sameChartContent(a: WatchlistItem, b: WatchlistItem): boolean {
  const content = ({ addedAt: _addedAt, updatedAt: _updatedAt, ...rest }: WatchlistItem) => rest;
  return canonicalJson(content(a)) === canonicalJson(content(b));
}

/**
 * Les règles d'un chart pour le passage commun. `strategyName` nomme une stratégie attachée dans le
 * journal d'une fusion.
 */
export function chartRules(
  strategyName: (strategyId: string) => string | undefined = () => undefined,
): CollectionRules<WatchlistItem, ChartRecord, WatchlistEntry> {
  return {
    ...WATCHLIST_SHAPE,
    recordIdOf: (record) => record.coin,
    nameOf: (document) => document.coin,
    documentOf: documentOfRecord,
    sameContent: sameChartContent,
    // Le compte n'écrit rien dans un chart pour lui-même : la version d'ici reste la sienne.
    atAccountVersion: (entry) => entry,
    afterWrite: (document) => document,
    settleDisagreement: (entry, current, now) =>
      settleChartDisagreement(entry, current, now, strategyName),
    asCreation: (document) => ({ document }),
    held: (entry) => chartConflictsOf(entry).length > 0,
  };
}

/**
 * Un désaccord avec le compte sur un chart, qui fait autorité : il a refusé une écriture ou une
 * suppression (`409`, `current` étant ce qu'il range), ou il range une version plus ancienne que
 * celle sur laquelle repose un chart à jour.
 *
 * | ici              | le compte                    | ce qui reste ici                                   |
 * | ---------------- | ---------------------------- | -------------------------------------------------- |
 * | une écriture     | rien                         | une création, renvoyée (« sent back »)             |
 * | une écriture     | une trace                    | le chart d'ici, qui fait revivre la trace          |
 * | une écriture     | un chart d'un build récent   | celui du compte ; les changements d'ici, perdus et dits |
 * | une écriture     | un autre chart               | la fusion, à envoyer si elle diffère du compte ; un conflit attend le choix, sans partir |
 * | une suppression  | rien, ou une trace           | rien : supprimé des deux côtés                     |
 * | une suppression  | le même contenu, plus récent | la suppression, à renvoyer à sa version            |
 * | une suppression  | un contenu changé ailleurs   | celui du compte : la suppression n'est pas appliquée |
 * | rien à envoyer   | une version plus ancienne    | celle du compte                                    |
 */
export function settleChartDisagreement(
  entry: WatchlistEntry,
  current: ChartRecord | null,
  now: number,
  strategyName: (strategyId: string) => string | undefined,
): Settled<WatchlistEntry> {
  const name = entry.document.coin;
  const entryOf = WATCHLIST_SHAPE.entry;
  const event = (kind: SyncEvent['kind'], detail?: string): SyncEvent => ({
    at: now,
    kind,
    name,
    ...(detail !== undefined ? { detail } : {}),
  });

  if (entry.pending === 'delete') {
    if (current === null || current.deletedAt !== null) return { entries: [], events: [] };
    const theirs = documentOfRecord(current);
    // Retiré ici, intact ailleurs : il est retiré. La version a pu monter sans que rien change.
    if (entry.baseDocument !== null && sameChartContent(theirs, entry.baseDocument)) {
      return { entries: [entryOf(theirs, current.version, 'delete', theirs)], events: [] };
    }
    return {
      entries: [entryOf(theirs, current.version, 'none', theirs)],
      events: [event('deletion-not-applied')],
    };
  }

  if (entry.pending === 'none') {
    if (current === null || current.deletedAt !== null) {
      return { entries: [], events: [event('deleted-on-account')] };
    }
    const theirs = documentOfRecord(current);
    return {
      entries: [entryOf(theirs, current.version, 'none', theirs)],
      events: sameChartContent(theirs, entry.document)
        ? []
        : [event('updated-from-account', 'the account went back to an earlier version')],
    };
  }

  // Une écriture en attente.
  if (current === null) {
    return { entries: [entryOf(entry.document, 0, 'write', null)], events: [event('sent-back')] };
  }
  if (current.deletedAt !== null) {
    // Retiré ailleurs, modifié ici : gardé. Une paire jamais rangée (`base` 0) qui rencontre une
    // trace est seulement rajoutée : elle n'a rien à annoncer.
    return {
      entries: [entryOf(entry.document, current.version, 'write', documentOfRecord(current))],
      events: entry.base > 0 ? [event('kept-after-deletion')] : [],
    };
  }

  const theirs = documentOfRecord(current);
  // Ce que ce build ne sait pas lire ne se fusionne pas : le compte le garde, et le journal le dit.
  if (isNewerThanThisBuild(theirs) || isNewerThanThisBuild(entry.document)) {
    return {
      entries: [entryOf(theirs, current.version, 'none', theirs)],
      events: [
        event(
          'updated-from-account',
          'one of the two versions was saved by a newer version of the app: the one on the ' +
            'account was kept, the changes made here were not',
        ),
      ],
    };
  }

  // Sur un conflit, ce qui a été fait ici reste à l'écran jusqu'au choix : c'est ce que
  // l'utilisateur regarde, et rien ne dit que l'autre côté est plus récent.
  const merged = mergeChart(entry.baseDocument, entry.document, theirs);
  const detail = merged.notes.map((note) => describeMergeNote(note, strategyName)).join('; ');
  const conflicts = conflictsAmong(merged.notes);
  if (conflicts.length > 0) {
    return {
      entries: [
        {
          ...entryOf(merged.document, current.version, 'write', theirs),
          conflict: { fields: conflicts.map(conflictFieldOf) },
        },
      ],
      events: [event('conflict', detail)],
    };
  }
  const toSend = !sameChartContent(merged.document, theirs);
  return {
    entries: [
      entryOf(
        toSend ? merged.document : theirs,
        current.version,
        toSend ? 'write' : 'none',
        theirs,
      ),
    ],
    events: [event('merged', detail === '' ? undefined : detail)],
  };
}

// ── Un conflit qui attend le choix de l'utilisateur ──────────────────────────

/**
 * Les conflits d'un chart qui attendent un choix, avec leurs deux valeurs relues : ce qui est ici, et
 * ce que le compte rangeait. Vide si rien n'attend — y compris quand un geste a réglé le conflit de
 * lui-même, en donnant au champ la valeur du compte ou en retirant l'élément.
 *
 * Seuls les champs que la fusion n'a pas tranchés y sont. Un geste fait ensuite sur un autre champ
 * porte sur ce que l'utilisateur voyait, changements du compte compris : il n'a rien à choisir.
 *
 * Un conflit n'existe que sur une écriture en attente : retirer le chart le tranche
 * (`withLocalRemoval`), et la relecture refuse un conflit rangé sur autre chose.
 */
export function chartConflictsOf(entry: WatchlistEntry): ChartConflict[] {
  const { conflict, document, baseDocument } = entry;
  if (conflict === null || baseDocument === null) return [];
  return conflict.fields
    .map((field) => conflictOn(field, document, baseDocument))
    .filter((one) => one !== null);
}

/**
 * L'utilisateur tranche le conflit d'un chart : garder ce qui a été fait ici (`device`), ou ce que
 * le compte range (`account`). Seuls les champs en conflit en dépendent ; le reste de la fusion est
 * gardé, comme `git merge -X ours` garde les changements de l'autre branche qui n'entrent en
 * conflit avec rien.
 *
 * Le chart repart ensuite au passage suivant, à la version du compte sur laquelle il repose. Si le
 * compte a encore changé entre-temps, ce passage refusera l'écriture et fusionnera de nouveau :
 * un nouveau conflit redemandera un choix. Un chart sans conflit qui attend ne change pas.
 */
export function resolveChartConflict(
  watchlist: WalletWatchlist,
  coin: string,
  keep: ChartSide,
  now: number,
): WalletWatchlist {
  const index = watchlist.entries.findIndex((candidate) => candidate.document.coin === coin);
  const entry = watchlist.entries[index];
  if (entry === undefined || chartConflictsOf(entry).length === 0) return watchlist;
  // `chartConflictsOf` ne rend rien sans eux : ce contrôle ne sert qu'à le dire au compilateur.
  const { conflict, baseDocument: theirs } = entry;
  if (conflict === null || theirs === null) return watchlist;

  let resolved: WatchlistEntry;
  if (keep === 'device') {
    resolved = { ...entry, conflict: null };
  } else {
    const document = conflict.fields.reduce(
      (chart, field) => withAccountValue(chart, theirs, field),
      entry.document,
    );
    resolved = sameChartContent(document, theirs)
      ? WATCHLIST_SHAPE.entry(theirs, entry.base, 'none', theirs)
      : WATCHLIST_SHAPE.entry(document, entry.base, 'write', theirs);
  }

  return withJournal(
    { ...watchlist, entries: watchlist.entries.map((one, i) => (i === index ? resolved : one)) },
    [
      {
        at: now,
        kind: 'conflict-resolved',
        name: coin,
        detail: keep === 'device' ? 'this device’s values kept' : 'the account’s values kept',
      },
    ],
  );
}

// ── La jonction : la première fois que cet appareil rejoint le compte ────────

/** Ce que deviendrait un chart d'ici en rejoignant le compte. */
export type ChartJoinOutcome =
  /** Le compte n'a pas ce chart, ou n'en a qu'une trace : il y sera écrit. */
  | 'send'
  /** Le compte range la même configuration : rien à faire. */
  | 'same'
  /** Le compte range une autre configuration : un choix, celle du compte par défaut. */
  | 'differs'
  /** Le compte range une version qu'un build plus récent a écrite : elle est gardée, sans choix. */
  | 'account-newer';

/**
 * Un chart d'ici dans le plan. Une paire qui diffère porte ses deux configurations : l'écran de la
 * jonction les résume pour qu'on choisisse en connaissance de cause (étape 5e).
 */
export type ChartJoinPair =
  | { coin: string; outcome: Exclude<ChartJoinOutcome, 'differs'> }
  | { coin: string; outcome: 'differs'; here: WatchlistItem; account: WatchlistItem };

export interface ChartJoinPlan {
  /** Les charts d'ici, dans leur ordre. */
  local: ChartJoinPair[];
  /** Les paires du compte qui arriveraient ici. */
  fromAccount: string[];
}

export function planChartJoin(
  watchlist: WalletWatchlist,
  records: readonly ChartRecord[],
): ChartJoinPlan {
  const byCoin = new Map(records.map((record) => [record.coin, record]));
  const joinable = joinableEntries(watchlist);
  const local = joinable.map((entry) =>
    joinPairOf(entry.document, byCoin.get(entry.document.coin)),
  );
  const localCoins = new Set(joinable.map((entry) => entry.document.coin));
  const fromAccount = records
    .filter((record) => record.deletedAt === null && !localCoins.has(record.coin))
    .map((record) => record.coin);
  return { local, fromAccount };
}

/**
 * La jonction se fait seule, envois compris, tant qu'aucune paire ne diffère (décidé le 2026-12-21) :
 * envoyer un chart que le compte n'a pas, ou en rapporter un qui manque ici, n'écrase rien, et le
 * journal dit ce qui est parti. Une paire qui diffère demande un choix, même si le défaut — le compte
 * — n'enverrait rien : garder un côté perd l'autre.
 */
export function chartJoinAsksNothing(plan: ChartJoinPlan): boolean {
  return plan.local.every(({ outcome }) => outcome !== 'differs');
}

/**
 * Applique la jonction, telle que `planChartJoin` l'a annoncée sur les mêmes charts. Une paire qui
 * diffère et que `choices` ne nomme pas garde la configuration du compte. Les écritures restent **en
 * attente** : c'est le passage qui suit qui les envoie.
 */
export function applyChartJoin(
  watchlist: WalletWatchlist,
  records: readonly ChartRecord[],
  serviceUrl: string,
  now: number,
  choices: ReadonlyMap<string, ChartSide> = new Map(),
): WalletWatchlist {
  const byCoin = new Map(records.map((record) => [record.coin, record]));
  const entryOf = WATCHLIST_SHAPE.entry;
  const entries: WatchlistEntry[] = [];
  const events: SyncEvent[] = [];
  const counts = { send: 0, same: 0, account: 0, device: 0, newer: 0 };

  const joinable = joinableEntries(watchlist);
  for (const { document } of joinable) {
    const record = byCoin.get(document.coin);
    const outcome = joinOutcomeOf(document, record);

    if (outcome === 'send' || record === undefined) {
      counts.send += 1;
      entries.push(
        record === undefined
          ? entryOf(document, 0, 'write', null)
          : entryOf(document, record.version, 'write', documentOfRecord(record)),
      );
      continue;
    }

    const theirs = documentOfRecord(record);
    if (outcome === 'same') {
      counts.same += 1;
      entries.push(entryOf(theirs, record.version, 'none', theirs));
    } else if (outcome === 'account-newer') {
      counts.newer += 1;
      entries.push(entryOf(theirs, record.version, 'none', theirs));
      events.push({
        at: now,
        kind: 'updated-from-account',
        name: document.coin,
        detail: 'saved on the account by a newer version of the app: kept from the account',
      });
    } else if ((choices.get(document.coin) ?? 'account') === 'account') {
      counts.account += 1;
      entries.push(entryOf(theirs, record.version, 'none', theirs));
      events.push({
        at: now,
        kind: 'updated-from-account',
        name: document.coin,
        detail: 'the account’s configuration chosen when joining',
      });
    } else {
      counts.device += 1;
      entries.push(entryOf(document, record.version, 'write', theirs));
    }
  }

  const localCoins = new Set(joinable.map((entry) => entry.document.coin));
  for (const record of records) {
    if (record.deletedAt !== null || localCoins.has(record.coin)) continue;
    const theirs = documentOfRecord(record);
    entries.push(entryOf(theirs, record.version, 'none', theirs));
    events.push({ at: now, kind: 'added-from-account', name: record.coin });
  }

  const summary = [
    `${counts.send} to send`,
    `${counts.same} already there`,
    ...(counts.account > 0 ? [`${counts.account} taken from the account`] : []),
    ...(counts.device > 0 ? [`${counts.device} kept from this device`] : []),
    ...(counts.newer > 0 ? [`${counts.newer} from a newer version of the app`] : []),
  ].join(', ');

  return withJournal(
    { ...watchlist, entries, account: { serviceUrl, joinedAt: now, lastSyncedAt: null } },
    [{ at: now, kind: 'joined', name: serviceUrl, detail: summary }, ...events],
  );
}

/**
 * Les charts qui rejoignent le compte. Une suppression en attente avant la jonction ne visait aucun
 * compte — elle ne survit pas à `resetForAnotherService`, et `withLocalRemoval` efface d'emblée ce
 * qui n'a jamais été rangé : il n'y a rien à lui dire.
 */
function joinableEntries(watchlist: WalletWatchlist): WatchlistEntry[] {
  return watchlist.entries.filter((entry) => entry.pending !== 'delete');
}

function joinOutcomeOf(document: WatchlistItem, record: ChartRecord | undefined): ChartJoinOutcome {
  return joinPairOf(document, record).outcome;
}

function joinPairOf(document: WatchlistItem, record: ChartRecord | undefined): ChartJoinPair {
  const { coin } = document;
  if (record === undefined || record.deletedAt !== null) return { coin, outcome: 'send' };
  const theirs = documentOfRecord(record);
  if (sameChartContent(document, theirs)) return { coin, outcome: 'same' };
  if (isNewerThanThisBuild(theirs)) return { coin, outcome: 'account-newer' };
  return { coin, outcome: 'differs', here: document, account: theirs };
}

// ── Un chart ouvert : un passage ne l'écrit pas ──────────────────────────────

/**
 * Ce qu'une écriture d'un passage laisse des charts ouverts (`open`) : leur contenu tel que la page
 * l'a lu (décidé le 2026-12-21, « Un chart ouvert ne change pas sous les doigts »).
 *
 * `watchlist-detail` lit la configuration une fois, à l'ouverture, puis chaque geste réécrit ses
 * listes entières. Un indicateur arrivé du compte pendant ce temps ne serait pas dans ces listes : le
 * geste suivant l'effacerait, à la nouvelle version du compte, donc sans `409` ni fusion. D'où :
 *
 * - **le contenu d'un chart ouvert ne change pas**, ni par une lecture, ni par la fusion d'un `409`,
 *   ni par une suppression faite ailleurs ; un chart que le compte apporte pendant que sa page est
 *   ouverte — une paire du bot, hors watchlist — n'apparaît pas, puisque la page se croit hors
 *   watchlist. Le chart reste à l'ancienne version : la lecture suivante le rapporte, et un geste fait
 *   dessus prend un `409` et se fusionne ;
 * - **le reste passe** quand le contenu est le même : la version d'une écriture acceptée, un conflit
 *   qui attend un choix sur les valeurs mêmes de la page ;
 * - **le journal ne dit pas** ce qui n'a pas été appliqué à un chart ouvert : ce qu'un passage y
 *   ajoute à son nom est retiré, et la lecture qui l'appliquera le dira.
 */
export function keepOpenCharts(
  before: WalletWatchlist,
  after: WalletWatchlist,
  open: ReadonlySet<string>,
): WalletWatchlist {
  if (after === before || open.size === 0) return after;

  let entries = after.entries;
  const kept = new Set<string>();
  for (const coin of open) {
    const beforeIndex = before.entries.findIndex((entry) => entry.document.coin === coin);
    const was = beforeIndex === -1 ? undefined : before.entries[beforeIndex];
    const index = entries.findIndex((entry) => entry.document.coin === coin);
    const is = index === -1 ? undefined : entries[index];
    if (was === undefined && is === undefined) continue;
    if (was && is && canonicalJson(was.document) === canonicalJson(is.document)) continue;

    kept.add(coin);
    if (was && is) {
      entries = entries.map((entry, i) => (i === index ? was : entry));
    } else if (was) {
      const at = Math.min(beforeIndex, entries.length);
      entries = [...entries.slice(0, at), was, ...entries.slice(at)];
    } else {
      entries = entries.filter((_, i) => i !== index);
    }
  }
  if (kept.size === 0) return after;

  const added = journalEventsAdded(before.journal, after.journal);
  const journal = [
    ...after.journal.slice(0, after.journal.length - added),
    ...after.journal.slice(after.journal.length - added).filter((event) => !kept.has(event.name)),
  ];
  return { ...after, entries, journal };
}

/**
 * Combien d'événements `withJournal` a ajoutés entre deux journaux : il ajoute à la fin et ne garde
 * que les derniers, donc le début du second est la fin du premier.
 */
function journalEventsAdded(before: readonly SyncEvent[], after: readonly SyncEvent[]): number {
  const same = (a: readonly SyncEvent[], b: readonly SyncEvent[]) =>
    a.length === b.length && a.every((event, i) => canonicalJson(event) === canonicalJson(b[i]));
  for (let added = 0; added < after.length; added += 1) {
    const kept = after.length - added;
    if (kept <= before.length && same(after.slice(0, kept), before.slice(before.length - kept))) {
      return added;
    }
  }
  return after.length;
}
