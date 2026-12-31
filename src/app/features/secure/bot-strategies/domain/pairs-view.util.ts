import { HttpErrorResponse } from '@angular/common/http';
import {
  storablePairOf,
  type AccountProfile,
  type IExchange,
  type PairConflict,
  type PairDocument,
  type PairNameTaken,
  type PairRecord,
} from '@syldel/trading-shared-types';
import { canonicalJson } from '@utils/canonical-json.util';

/**
 * ============================================================================
 * Bot Strategies, depuis l'étape 5a : les paires du compte, une par une
 *
 * Deux lectures font l'écran :
 *
 * - `GET /pairs`, les paires **avec leur `id` et leur version** — ce qu'il
 *   faut pour écrire l'une d'elles sans écraser ce qu'un autre appareil a
 *   fait ;
 * - `/auth/me`, pour les exchanges du compte et leur interrupteur.
 *
 * Les paires ne se lisent plus dans `/auth/me` ici : on y perdrait la version.
 * ============================================================================
 */

/** Un exchange du compte et ses paires, dans la forme que la liste et la modale de paire lisent. */
export interface ExchangeEntry {
  key: string;
  /** `false` pour un exchange que seules des paires nomment : il n'a pas d'interrupteur sur le compte. */
  onAccount: boolean;
  value: IExchange & { pairs: PairRecord[] };
}

/**
 * Les exchanges dans l'ordre du compte, chacun avec ses paires dans l'ordre de
 * création. Une paire dont l'exchange n'est plus sur le compte reçoit sa propre
 * entrée, sans interrupteur : la cacher la ferait disparaître sans un mot, alors
 * que le bot la reçoit (le compte fait de même dans `/internal/users`).
 */
export function exchangeEntriesOf(
  user: AccountProfile | null,
  records: readonly PairRecord[],
): ExchangeEntry[] {
  const entries = new Map<string, ExchangeEntry>();

  for (const [key, exchange] of Object.entries(user?.tradingSettings ?? {})) {
    entries.set(key, { key, onAccount: true, value: { enabled: exchange?.enabled, pairs: [] } });
  }
  for (const record of records) {
    let entry = entries.get(record.exchange);
    if (!entry) {
      entry = { key: record.exchange, onAccount: false, value: { pairs: [] } };
      entries.set(record.exchange, entry);
    }
    entry.value.pairs.push(record);
  }

  return [...entries.values()];
}

/**
 * Les paires que `/auth/me` rend et que la collection n'a pas : celles d'un
 * compte pas encore migré, servies depuis l'ancien emplacement. Le bot les
 * exécute, mais le compte refuse toute écriture de paire tant qu'elles y sont
 * (`PAIRS_NOT_MIGRATED`) — l'écran doit le dire, pas les montrer comme
 * absentes.
 *
 * En `exchange/nom`. Vide pour un compte migré.
 *
 * ⚠️ À appeler sur les deux lectures d'un même chargement, jamais sur des
 * `records` qu'une écriture a fait bouger depuis : `/auth/me` n'en sait rien,
 * et une paire supprimée ici serait nommée « non migrée ».
 */
export function unmigratedPairsOf(
  user: AccountProfile | null,
  records: readonly PairRecord[],
): string[] {
  const stored = new Set(records.map((record) => `${record.exchange}/${record.name}`));
  return Object.entries(user?.tradingSettings ?? {}).flatMap(([key, exchange]) =>
    (exchange?.pairs ?? [])
      .map((pair) => `${key}/${pair.name}`)
      .filter((label) => !stored.has(label)),
  );
}

/**
 * La paire telle qu'elle s'envoie : ses champs seuls, **provenance comprise**. Une
 * paire de l'écran est un `PairRecord`, et ses `id`, `exchange` ou `version`
 * envoyés dans le corps seraient refusés par le compte (`UNKNOWN_FIELD`).
 *
 * `storablePairOf` et non `exchangePairOf` (contrat 0.43.0) : le compte retire
 * la provenance d'une paire écrite sans elle. Basculer un interrupteur ou régler
 * un stop avec la vue du bot délierait donc la paire de la bibliothèque, sans
 * que personne l'ait demandé.
 */
export function sendablePair(pair: PairDocument): PairDocument {
  return storablePairOf(pair);
}

/**
 * Ce que le compte range, quand il refuse une écriture périmée : la paire
 * actuelle, ou `null` si elle a été supprimée ailleurs. `undefined` pour tout
 * autre échec, qui n'est pas un conflit.
 */
export function staleConflictOf(error: unknown): PairRecord | null | undefined {
  if (!(error instanceof HttpErrorResponse) || error.status !== 409) return undefined;
  const body = error.error as Partial<PairConflict> | null;
  if (body?.code !== 'STALE_VERSION') return undefined;
  return body.current ?? null;
}

/** La paire qui porte déjà ce nom, quand le compte refuse un ajout pour cette raison ; `null` sinon. */
export function nameTakenBy(error: unknown): PairRecord | null {
  if (!(error instanceof HttpErrorResponse) || error.status !== 409) return null;
  const body = error.error as Partial<PairNameTaken> | null;
  return body?.code === 'PAIR_NAME_TAKEN' ? (body.current ?? null) : null;
}

/**
 * Le compte range-t-il exactement ce qu'on a écrit, provenance comprise ? Dit d'un conflit s'il vient de
 * notre propre écriture, passée alors que sa réponse s'est perdue.
 */
export function isSamePair(a: PairDocument, b: PairDocument): boolean {
  return canonicalJson(storablePairOf(a)) === canonicalJson(storablePairOf(b));
}

/**
 * Ce qui diffère entre la paire qu'on voulait écrire et celle que le compte
 * range, une phrase par champ — pour que choisir « garder la mienne » ou « la
 * leur » se fasse en connaissant ce qu'on écrase.
 */
export function describePairConflict(mine: PairDocument, theirs: PairRecord | null): string[] {
  if (theirs === null) return ['It was deleted on another device.'];

  const lines: string[] = [];
  if (theirs.name !== mine.name) {
    lines.push(`Market: ${theirs.name} on the account, ${mine.name} here.`);
  }
  if (theirs.ratio !== mine.ratio) {
    lines.push(`Ratio: ${theirs.ratio}% on the account, ${mine.ratio}% here.`);
  }
  if (theirs.interval !== mine.interval) {
    lines.push(`Interval: ${theirs.interval} on the account, ${mine.interval} here.`);
  }
  if ((theirs.enabled === true) !== (mine.enabled === true)) {
    lines.push(
      `${theirs.enabled === true ? 'Enabled' : 'Disabled'} on the account, ` +
        `${mine.enabled === true ? 'enabled' : 'disabled'} here.`,
    );
  }
  if (JSON.stringify(theirs.strategy ?? null) !== JSON.stringify(mine.strategy ?? null)) {
    const theirName = theirs.strategy?.name ?? 'no strategy';
    const myName = mine.strategy?.name ?? 'no strategy';
    lines.push(
      theirName === myName
        ? `Strategy “${theirName}”: its settings differ.`
        : `Strategy: “${theirName}” on the account, “${myName}” here.`,
    );
  }
  // Une version de plus sans différence visible : une écriture identique, ou un
  // aller-retour. Le dire plutôt qu'afficher une liste vide.
  if (lines.length === 0) lines.push('Its content is the same as yours.');
  return lines;
}

/** Remplace une paire par sa version rangée, à sa place dans la liste. */
export function withRecord(records: readonly PairRecord[], saved: PairRecord): PairRecord[] {
  return records.map((record) => (record.id === saved.id ? saved : record));
}
