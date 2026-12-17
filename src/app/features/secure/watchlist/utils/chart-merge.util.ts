import type { ActiveIndicator } from '@shared/components/indicator-picker/models/indicator.model';
import { formatIndicatorLabel } from '@shared/components/indicator-picker/utils/indicator-label.util';
import type { CandleInterval } from '@syldel/hl-shared-types';
import { canonicalJson } from '@utils/canonical-json.util';
import {
  INTERVAL_LABELS,
  WATCHLIST_ITEM_SCHEMA_VERSION,
  type ExpressionRef,
  type StrategyRef,
  type WatchlistItem,
} from '../models/watchlist-item.model';
import { isNewerThanThisBuild } from './watchlist-store.util';

/**
 * ============================================================================
 * 🔀 LA FUSION DE DEUX VERSIONS D'UN CHART (étape 5b, 2026-12-17)
 *
 * Un chart par paire : quand le compte refuse une écriture (`409`) parce qu'un
 * autre appareil a changé le même chart, il n'y a pas de copie possible comme
 * pour une stratégie. Les deux versions se **fusionnent**, élément par élément,
 * contre la dernière version commune, comme git fusionne deux branches — voir
 * « Les conflits : fusion élément par élément » dans
 * `docs/watchlist/account-sync.md`, dont chaque ligne du tableau est un test.
 *
 * Les éléments : l'intervalle, chaque indicateur (par `id`), chaque stratégie
 * attachée (par `strategyId`), chaque expression (par `id`). L'état affiché ou
 * masqué d'un indicateur est un champ à part de ses réglages : un RSI masqué ici
 * et passé à 21 ailleurs garde les deux changements.
 *
 * Quand les deux côtés changent le même champ différemment, **la fusion ne
 * choisit pas** : elle prend la valeur du côté qu'on lui dit de préférer, et
 * nomme le conflit avec ses deux valeurs (`MergeNote`). Décidé le 2026-12-17 :
 * un conflit n'existe que si un appareil a modifié une version périmée, et selon
 * l'ordre des gestes, c'est tantôt ici, tantôt le compte qui a la décision la
 * plus récente. Rien ne permet de le savoir — `updatedAt` date le chart entier,
 * pas chaque champ —, donc l'utilisateur tranche (`settleChartDisagreement`).
 *
 * Fonction pure, sans date ni hasard : la même entrée rend toujours le même
 * chart.
 * ============================================================================
 */

/**
 * Un côté d'un chart : celui de cet appareil, ou celui que le compte range. Ce que la fusion
 * préfère sur un conflit, et ce que l'utilisateur garde — à la première jonction comme sur un
 * conflit.
 */
export type ChartSide = 'device' | 'account';

/** Un élément d'un chart, tel que le journal le nomme. */
export type MergedElement =
  | { kind: 'interval' }
  | { kind: 'indicator'; label: string }
  | { kind: 'strategy'; strategyId: string }
  | { kind: 'expression'; id: string };

/** Ce que la fusion a rencontré, et que le journal doit dire. */
export type MergeNote =
  /**
   * Le même champ changé des deux côtés, différemment : **un conflit**, que la fusion ne tranche
   * pas. Ses deux valeurs, pour que l'utilisateur voie ce qu'il choisit.
   */
  | {
      kind: 'changed-on-both';
      element: MergedElement;
      field: 'interval' | 'settings' | 'visible';
      here: unknown;
      account: unknown;
    }
  /** Retiré ici, modifié ailleurs : l'élément est gardé, modifié. Rien n'est perdu, rien à choisir. */
  | { kind: 'removed-here-changed-elsewhere'; element: MergedElement }
  /** Retiré ailleurs, modifié ici : l'élément est gardé, modifié. Rien n'est perdu, rien à choisir. */
  | { kind: 'removed-elsewhere-changed-here'; element: MergedElement };

/** Un conflit : le même champ changé des deux côtés, différemment. */
export type ChartConflict = Extract<MergeNote, { kind: 'changed-on-both' }>;

export interface MergedChart {
  document: WatchlistItem;
  notes: MergeNote[];
}

/** Les conflits parmi les notes d'une fusion : ce qui demande un choix. */
export function conflictsAmong(notes: readonly MergeNote[]): ChartConflict[] {
  return notes.filter((note): note is ChartConflict => note.kind === 'changed-on-both');
}

/**
 * Fusionne la version d'ici et celle du compte, contre `reference`, la dernière version commune.
 * Un conflit prend la valeur de `prefer`, et se nomme dans les notes.
 *
 * - **`reference` à `null`** — deux appareils ont créé la même paire sans s'être vus : rien n'est
 *   commun, tout est « ajouté de chaque côté ». Deux indicateurs différents sont gardés tous les
 *   deux ; un même champ qui diffère est un conflit. Une référence venue d'un build plus récent,
 *   que ce build ne sait pas lire, est traitée de même ;
 * - l'**ordre** des éléments est celui du compte ; ce qui n'existe qu'ici s'ajoute à la fin, dans
 *   l'ordre d'ici ;
 * - l'**enveloppe** est celle du compte (paire, date d'ajout), et `updatedAt` la plus récente des
 *   deux : la fusion n'est pas une modification de l'utilisateur.
 *
 * @throws si l'une des deux versions vient d'un build plus récent : ce build ne sait pas la lire, la
 * fusionner perdrait ce qu'il ignore. L'appelant en décide avant (`settleChartDisagreement`).
 */
export function mergeChart(
  reference: WatchlistItem | null,
  here: WatchlistItem,
  account: WatchlistItem,
  prefer: ChartSide,
): MergedChart {
  if (isNewerThanThisBuild(here) || isNewerThanThisBuild(account)) {
    throw new Error(
      `The ${account.coin} chart cannot be merged: one side was saved by a newer version of the app.`,
    );
  }
  const common = reference !== null && !isNewerThanThisBuild(reference) ? reference : null;
  const notes: MergeNote[] = [];

  const interval = mergeField(
    common ? { value: common.interval } : null,
    here.interval,
    account.interval,
    prefer,
    (mine, theirs) => {
      notes.push({
        kind: 'changed-on-both',
        element: { kind: 'interval' },
        field: 'interval',
        here: mine,
        account: theirs,
      });
    },
  );

  const lists = { prefer, notes };
  const layout = {
    activeIndicators: mergeList(
      common?.layout.activeIndicators ?? null,
      here.layout.activeIndicators,
      account.layout.activeIndicators,
      INDICATORS,
      lists,
    ),
    strategyRefs: mergeList(
      common?.layout.strategyRefs ?? null,
      here.layout.strategyRefs,
      account.layout.strategyRefs,
      STRATEGY_REFS,
      lists,
    ),
    expressionRefs: mergeList(
      common?.layout.expressionRefs ?? null,
      here.layout.expressionRefs,
      account.layout.expressionRefs,
      EXPRESSION_REFS,
      lists,
    ),
  };

  return {
    document: {
      coin: account.coin,
      interval,
      addedAt: account.addedAt,
      updatedAt: Math.max(here.updatedAt, account.updatedAt),
      schemaVersion: WATCHLIST_ITEM_SCHEMA_VERSION,
      layout,
    },
    notes,
  };
}

/**
 * Une note de fusion en quelques mots, pour le journal et pour l'écran qui demande le choix.
 * `strategyName` nomme une stratégie attachée par son `strategyId` ; inconnue de la bibliothèque,
 * elle est nommée par son identifiant.
 */
export function describeMergeNote(
  note: MergeNote,
  strategyName: (strategyId: string) => string | undefined,
): string {
  const element = elementLabel(note.element, strategyName);
  switch (note.kind) {
    case 'removed-here-changed-elsewhere':
      return `${element} removed here but changed on another device: kept`;
    case 'removed-elsewhere-changed-here':
      return `${element} removed on another device but changed here: kept`;
    case 'changed-on-both':
      if (note.field === 'interval') {
        return `interval: ${intervalLabel(note.here)} here, ${intervalLabel(note.account)} on the account`;
      }
      if (note.field === 'visible') {
        return `${element}: ${shown(note.here)} here, ${shown(note.account)} on the account`;
      }
      return `${element}: settings changed here and on the account`;
  }
}

// ── Les listes d'un chart ────────────────────────────────────────────────────

/**
 * Ce qu'une liste du chart dit de ses éléments : leur identité, et les champs qui se fusionnent
 * séparément — ceux dont un changement d'un côté ne doit pas effacer celui de l'autre.
 */
interface ListRules<T> {
  keyOf(item: T): string;
  fieldsOf(item: T): Record<string, unknown>;
  rebuild(key: string, fields: Record<string, unknown>): T;
  element(item: T): MergedElement;
}

/** Ce qui vaut pour toutes les listes d'une fusion : le côté préféré, et les notes à compléter. */
interface ListMerge {
  prefer: ChartSide;
  notes: MergeNote[];
}

/** Un indicateur : ses réglages d'un côté, son état affiché ou masqué de l'autre. */
const INDICATORS: ListRules<ActiveIndicator> = {
  keyOf: (indicator) => indicator.id,
  fieldsOf: ({ visible, ...settings }) => ({ settings, visible }),
  rebuild: (_key, fields) =>
    ({
      ...(fields['settings'] as Omit<ActiveIndicator, 'visible'>),
      visible: fields['visible'],
    }) as ActiveIndicator,
  element: (indicator) => ({ kind: 'indicator', label: formatIndicatorLabel(indicator.request) }),
};

const STRATEGY_REFS: ListRules<StrategyRef> = {
  keyOf: (ref) => ref.strategyId,
  fieldsOf: (ref) => ({ visible: ref.visible }),
  rebuild: (strategyId, fields) => ({ strategyId, visible: fields['visible'] as boolean }),
  element: (ref) => ({ kind: 'strategy', strategyId: ref.strategyId }),
};

const EXPRESSION_REFS: ListRules<ExpressionRef> = {
  keyOf: (ref) => ref.id,
  fieldsOf: (ref) => ({ visible: ref.visible }),
  rebuild: (id, fields) => ({ id, visible: fields['visible'] as boolean }),
  element: (ref) => ({ kind: 'expression', id: ref.id }),
};

/**
 * Une liste fusionnée, élément par élément.
 *
 * | référence | ici | compte | ce qui est gardé                                               |
 * | --------- | --- | ------ | -------------------------------------------------------------- |
 * | —         | ✓   | —      | celui d'ici (ajouté ici)                                       |
 * | —         | —   | ✓      | celui du compte (ajouté ailleurs)                              |
 * | ✓         | ✓   | —      | rien s'il est intact ici ; sinon celui d'ici, annoncé          |
 * | ✓         | —   | ✓      | rien s'il est intact ailleurs ; sinon celui du compte, annoncé |
 * | ✓ ou —    | ✓   | ✓      | champ par champ (`mergeField`)                                 |
 */
function mergeList<T>(
  reference: readonly T[] | null,
  here: readonly T[],
  account: readonly T[],
  rules: ListRules<T>,
  merge: ListMerge,
): T[] {
  const byKey = (items: readonly T[] | null) =>
    new Map((items ?? []).map((item) => [rules.keyOf(item), item]));
  const common = byKey(reference);
  const mine = byKey(here);
  const theirs = byKey(account);
  const merged: T[] = [];

  for (const item of account) {
    const key = rules.keyOf(item);
    const base = common.get(key);
    const local = mine.get(key);
    if (local !== undefined) {
      merged.push(mergeElement(base ?? null, local, item, rules, merge));
    } else if (base === undefined) {
      merged.push(item);
    } else if (!same(item, base)) {
      merge.notes.push({ kind: 'removed-here-changed-elsewhere', element: rules.element(item) });
      merged.push(item);
    }
  }

  for (const item of here) {
    const key = rules.keyOf(item);
    if (theirs.has(key)) continue;
    const base = common.get(key);
    if (base === undefined) {
      merged.push(item);
    } else if (!same(item, base)) {
      merge.notes.push({ kind: 'removed-elsewhere-changed-here', element: rules.element(item) });
      merged.push(item);
    }
  }

  return merged;
}

/** Un élément présent des deux côtés : chacun de ses champs se fusionne seul. */
function mergeElement<T>(
  reference: T | null,
  here: T,
  account: T,
  rules: ListRules<T>,
  merge: ListMerge,
): T {
  const common = reference === null ? null : rules.fieldsOf(reference);
  const mine = rules.fieldsOf(here);
  const theirs = rules.fieldsOf(account);
  const fields: Record<string, unknown> = {};
  for (const name of Object.keys(theirs)) {
    fields[name] = mergeField(
      common === null ? null : { value: common[name] },
      mine[name],
      theirs[name],
      merge.prefer,
      (hereValue, accountValue) => {
        merge.notes.push({
          kind: 'changed-on-both',
          element: rules.element(account),
          field: name as 'settings' | 'visible',
          here: hereValue,
          account: accountValue,
        });
      },
    );
  }
  return rules.rebuild(rules.keyOf(account), fields);
}

/**
 * Un champ fusionné : celui du côté qui l'a changé depuis la référence. Changé des deux côtés à
 * l'identique, ce contenu ; différemment, celui de `prefer`, et `onConflict` le fait dire. Sans
 * référence, deux valeurs différentes sont un changement des deux côtés.
 */
function mergeField<T>(
  reference: { value: T } | null,
  here: T,
  account: T,
  prefer: ChartSide,
  onConflict: (here: T, account: T) => void,
): T {
  if (reference !== null && same(here, reference.value)) return account;
  if (reference !== null && same(account, reference.value)) return here;
  if (same(here, account)) return account;
  onConflict(here, account);
  return prefer === 'device' ? here : account;
}

function same(a: unknown, b: unknown): boolean {
  return canonicalJson(a) === canonicalJson(b);
}

function elementLabel(
  element: MergedElement,
  strategyName: (strategyId: string) => string | undefined,
): string {
  switch (element.kind) {
    case 'interval':
      return 'interval';
    case 'indicator':
      return element.label;
    case 'strategy':
      return `strategy “${strategyName(element.strategyId) ?? element.strategyId}”`;
    case 'expression':
      return `expression ${element.id}`;
  }
}

function intervalLabel(interval: unknown): string {
  return INTERVAL_LABELS[interval as CandleInterval] ?? String(interval);
}

function shown(visible: unknown): string {
  return visible === true ? 'shown' : 'hidden';
}
