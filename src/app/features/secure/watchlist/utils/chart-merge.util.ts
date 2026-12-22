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
import { isNewerThanThisBuild, type ConflictField } from './watchlist-store.util';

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
 * choisit pas** : elle garde la valeur d'ici, celle que l'utilisateur regarde, et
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
 * Un côté d'un chart : celui de cet appareil, ou celui que le compte range. Ce que l'utilisateur
 * garde, à la première jonction comme sur un conflit.
 */
export type ChartSide = 'device' | 'account';

/** Un élément d'un chart, tel que le journal le nomme. */
export type MergedElement =
  | { kind: 'interval' }
  | { kind: 'indicator'; id: string; label: string }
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

/** Ce qu'une entrée range d'un conflit : le champ, sans ses valeurs. */
export function conflictFieldOf({ element, field }: ChartConflict): ConflictField {
  switch (element.kind) {
    case 'interval':
      return { element: 'interval' };
    case 'indicator':
      return {
        element: 'indicator',
        id: element.id,
        field: field === 'settings' ? 'settings' : 'visible',
      };
    case 'strategy':
      return { element: 'strategy', id: element.strategyId };
    case 'expression':
      return { element: 'expression', id: element.id };
  }
}

/**
 * Ce champ entre le chart d'ici et celui du compte, avec ses deux valeurs, ou `null` s'il n'y a plus
 * rien à choisir : les deux côtés disent la même chose, ou l'élément a été retiré.
 */
export function conflictOn(
  field: ConflictField,
  here: WatchlistItem,
  account: WatchlistItem,
): ChartConflict | null {
  const [mine, theirs] = [here.layout, account.layout];
  switch (field.element) {
    case 'interval':
      return here.interval === account.interval
        ? null
        : {
            kind: 'changed-on-both',
            element: { kind: 'interval' },
            field: 'interval',
            here: here.interval,
            account: account.interval,
          };
    case 'indicator':
      return conflictInList(
        mine.activeIndicators,
        theirs.activeIndicators,
        INDICATORS,
        field.id,
        field.field,
      );
    case 'strategy':
      return conflictInList(
        mine.strategyRefs,
        theirs.strategyRefs,
        STRATEGY_REFS,
        field.id,
        'visible',
      );
    case 'expression':
      return conflictInList(
        mine.expressionRefs,
        theirs.expressionRefs,
        EXPRESSION_REFS,
        field.id,
        'visible',
      );
  }
}

/** Le chart d'ici, avec la valeur du compte pour ce seul champ. */
export function withAccountValue(
  here: WatchlistItem,
  account: WatchlistItem,
  field: ConflictField,
): WatchlistItem {
  const [mine, theirs] = [here.layout, account.layout];
  switch (field.element) {
    case 'interval':
      return { ...here, interval: account.interval };
    case 'indicator':
      return {
        ...here,
        layout: {
          ...mine,
          activeIndicators: withValueFrom(
            mine.activeIndicators,
            theirs.activeIndicators,
            INDICATORS,
            field.id,
            field.field,
          ),
        },
      };
    case 'strategy':
      return {
        ...here,
        layout: {
          ...mine,
          strategyRefs: withValueFrom(
            mine.strategyRefs,
            theirs.strategyRefs,
            STRATEGY_REFS,
            field.id,
            'visible',
          ),
        },
      };
    case 'expression':
      return {
        ...here,
        layout: {
          ...mine,
          expressionRefs: withValueFrom(
            mine.expressionRefs,
            theirs.expressionRefs,
            EXPRESSION_REFS,
            field.id,
            'visible',
          ),
        },
      };
  }
}

/**
 * Fusionne la version d'ici et celle du compte, contre `reference`, la dernière version commune.
 * Un conflit garde la valeur d'ici, et se nomme dans les notes.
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

  const layout = {
    activeIndicators: mergeList(
      common?.layout.activeIndicators ?? null,
      here.layout.activeIndicators,
      account.layout.activeIndicators,
      INDICATORS,
      notes,
    ),
    strategyRefs: mergeList(
      common?.layout.strategyRefs ?? null,
      here.layout.strategyRefs,
      account.layout.strategyRefs,
      STRATEGY_REFS,
      notes,
    ),
    expressionRefs: mergeList(
      common?.layout.expressionRefs ?? null,
      here.layout.expressionRefs,
      account.layout.expressionRefs,
      EXPRESSION_REFS,
      notes,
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

/** Le nom d'un élément par son identifiant, ou `undefined` s'il est inconnu ici. */
export type ElementName = (id: string) => string | undefined;

/**
 * Une note de fusion en quelques mots, pour le journal et pour l'écran qui demande le choix.
 * `strategyName` nomme une stratégie attachée par son `strategyId`, `expressionName` une expression
 * par son `id` ; inconnues, elles sont nommées par leur identifiant.
 */
export function describeMergeNote(
  note: MergeNote,
  strategyName: ElementName,
  expressionName: ElementName = () => undefined,
): string {
  const element = elementLabel(note.element, strategyName, expressionName);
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
      return describeSettings(
        element,
        note.here as IndicatorSettings,
        note.account as IndicatorSettings,
      );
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

/** Les réglages d'un indicateur : tout, sauf son état affiché ou masqué. */
type IndicatorSettings = Omit<ActiveIndicator, 'visible'>;

/** Un indicateur : ses réglages d'un côté, son état affiché ou masqué de l'autre. */
const INDICATORS: ListRules<ActiveIndicator> = {
  keyOf: (indicator) => indicator.id,
  fieldsOf: ({ visible, ...settings }) => ({ settings, visible }),
  rebuild: (_key, fields) =>
    ({
      ...(fields['settings'] as IndicatorSettings),
      visible: fields['visible'],
    }) as ActiveIndicator,
  element: (indicator) => ({
    kind: 'indicator',
    id: indicator.id,
    label: formatIndicatorLabel(indicator.request),
  }),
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
  notes: MergeNote[],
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
      merged.push(mergeElement(base ?? null, local, item, rules, notes));
    } else if (base === undefined) {
      merged.push(item);
    } else if (!same(item, base)) {
      notes.push({ kind: 'removed-here-changed-elsewhere', element: rules.element(item) });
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
      notes.push({ kind: 'removed-elsewhere-changed-here', element: rules.element(item) });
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
  notes: MergeNote[],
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
      (hereValue, accountValue) => {
        notes.push({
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

/** Un champ d'un élément, comparé entre les deux côtés. Voir `conflictOn`. */
function conflictInList<T>(
  here: readonly T[],
  account: readonly T[],
  rules: ListRules<T>,
  key: string,
  field: 'settings' | 'visible',
): ChartConflict | null {
  const mine = here.find((item) => rules.keyOf(item) === key);
  const theirs = account.find((item) => rules.keyOf(item) === key);
  if (mine === undefined || theirs === undefined) return null;
  const [hereValue, accountValue] = [rules.fieldsOf(mine)[field], rules.fieldsOf(theirs)[field]];
  if (same(hereValue, accountValue)) return null;
  return {
    kind: 'changed-on-both',
    element: rules.element(theirs),
    field,
    here: hereValue,
    account: accountValue,
  };
}

/** La liste d'ici, un seul champ d'un seul élément prenant la valeur du compte. */
function withValueFrom<T>(
  here: readonly T[],
  account: readonly T[],
  rules: ListRules<T>,
  key: string,
  field: 'settings' | 'visible',
): T[] {
  const theirs = account.find((item) => rules.keyOf(item) === key);
  return here.map((item) =>
    theirs === undefined || rules.keyOf(item) !== key
      ? item
      : rules.rebuild(key, {
          ...rules.fieldsOf(item),
          [field]: rules.fieldsOf(theirs)[field],
        }),
  );
}

/**
 * Un champ fusionné : celui du côté qui l'a changé depuis la référence. Changé des deux côtés à
 * l'identique, ce contenu ; différemment, celui d'ici, et `onConflict` le fait dire. Sans référence,
 * deux valeurs différentes sont un changement des deux côtés.
 */
function mergeField<T>(
  reference: { value: T } | null,
  here: T,
  account: T,
  onConflict: (here: T, account: T) => void,
): T {
  if (reference !== null && same(here, reference.value)) return account;
  if (reference !== null && same(account, reference.value)) return here;
  if (same(here, account)) return account;
  onConflict(here, account);
  return here;
}

function same(a: unknown, b: unknown): boolean {
  return canonicalJson(a) === canonicalJson(b);
}

function elementLabel(
  element: MergedElement,
  strategyName: ElementName,
  expressionName: ElementName,
): string {
  switch (element.kind) {
    case 'interval':
      return 'interval';
    case 'indicator':
      return element.label;
    case 'strategy':
      return `strategy “${strategyName(element.strategyId) ?? element.strategyId}”`;
    case 'expression':
      return `expression ${expressionName(element.id) ?? element.id}`;
  }
}

/**
 * Un conflit sur les réglages d'un indicateur. Ses deux noms quand ils diffèrent — « EMA 21 » et
 * « EMA 50 » disent tout. Au même nom, ce sont les couleurs ou les lignes de niveau, qui ne
 * s'écrivent pas en deux mots ; à défaut, un réglage que le nom ne porte pas.
 */
function describeSettings(
  element: string,
  here: IndicatorSettings,
  account: IndicatorSettings,
): string {
  const [mine, theirs] = [here, account].map(({ request }) => formatIndicatorLabel(request));
  if (mine !== theirs) return `indicator: ${mine} here, ${theirs} on the account`;
  return same(here.request, account.request)
    ? `${element}: other colors or lines here than on the account`
    : `${element}: other settings here than on the account`;
}

function intervalLabel(interval: unknown): string {
  return INTERVAL_LABELS[interval as CandleInterval] ?? String(interval);
}

function shown(visible: unknown): string {
  return visible === true ? 'shown' : 'hidden';
}
