import { HttpErrorResponse } from '@angular/common/http';
import type { AccountProfile, PairDocument, PairRecord } from '@syldel/trading-shared-types';
import { loadFailureReason } from '@shared/components/refreshable-layout/load-failure-reason';
import { asSentence, extractErrorMessage } from '@utils/hl-error.utils';
import { isSamePair } from './pairs-view.util';

/**
 * ============================================================================
 * Un enregistrement qui n'a pas abouti, et qui le reste à l'écran
 *
 * Jusqu'au 2026-12-31, un échec n'était dit que par un toast de 5 secondes.
 * Une paire qu'on croit désactivée est alors une paire que le bot trade encore.
 *
 * Le même toast affirmait « The account still holds the previous state » après
 * une coupure : personne n'en sait rien, l'écriture a pu passer avant elle. Les
 * deux cas se disent donc différemment, et c'est la lecture suivante du compte
 * qui tranche (`failuresAfterLoad`).
 *
 * L'échec garde ce qu'on voulait écrire : l'éditeur est déjà fermé, et une
 * stratégie modifiée était à refaire. « Try again » la renvoie.
 * ============================================================================
 */

/**
 * L'écriture d'une paire entière à la version de `record`. `switch` : seul l'interrupteur a été touché ;
 * `content` : la fiche, le builder ou la bibliothèque.
 */
export interface PairWriteRequest {
  kind: 'switch' | 'content';
  record: PairRecord;
  pair: PairDocument;
}

/** Ce qu'on a demandé au compte, en entier : de quoi le renvoyer, et reconnaître qu'il l'a pris. */
export type SaveRequest =
  | PairWriteRequest
  | { kind: 'removal'; record: PairRecord }
  | { kind: 'new-pair'; exchange: string; pair: PairDocument }
  | { kind: 'exchange'; exchange: string; enabled: boolean };

export interface SaveFailure {
  request: SaveRequest;
  reason: string;
  /** Aucune réponse claire : le compte a **peut-être** enregistré. */
  unsure: boolean;
  /** `false` quand le renvoi serait refusé à coup sûr, sans même partir. */
  retryable: boolean;
}

/**
 * Une clé par sorte de demande, et non par paire : un interrupteur qui réussit n'efface pas une stratégie
 * qui attend d'être renvoyée. Une nouvelle modification, elle, remplace la précédente.
 */
export function saveRequestKey(request: SaveRequest): string {
  switch (request.kind) {
    case 'new-pair':
      return `add:${request.exchange}:${request.pair.name}`;
    case 'exchange':
      return `exchange:${request.exchange}`;
    default:
      return `${request.record.id}:${request.kind}`;
  }
}

export function saveFailureOf(request: SaveRequest, error: unknown): SaveFailure {
  // Seul un 4xx est un refus : le compte l'a rendu avant d'écrire. Une coupure, un 5xx ou une réponse
  // illisible ne disent pas ce qui s'est passé.
  const refused = error instanceof HttpErrorResponse && error.status >= 400 && error.status < 500;
  const unanswered = error instanceof HttpErrorResponse && !refused;
  return {
    request,
    reason: asSentence(
      unanswered ? loadFailureReason(error) : extractErrorMessage(error as HttpErrorResponse),
    ),
    unsure: !refused,
    retryable: true,
  };
}

/** Les échecs que l'état du compte ne dément pas : il n'est toujours pas dans l'état demandé. */
export function unsettledFailures(
  failures: ReadonlyMap<string, SaveFailure>,
  user: AccountProfile | null,
  records: readonly PairRecord[],
): ReadonlyMap<string, SaveFailure> {
  return new Map([...failures].filter(([, { request }]) => !isSettled(request, user, records)));
}

/**
 * Ce qui reste à dire une fois le compte relu : un échec que le compte a pris malgré tout s'efface,
 * l'écran montrant déjà le résultat ; les autres restent, et ne sont plus incertains.
 *
 * Ils restent même après un tirer-pour-rafraîchir : une relecture part aussi seule, au retour au premier
 * plan, et effacerait le message avant qu'il soit lu.
 */
export function failuresAfterLoad(
  failures: ReadonlyMap<string, SaveFailure>,
  user: AccountProfile | null,
  records: readonly PairRecord[],
): ReadonlyMap<string, SaveFailure> {
  return new Map(
    [...unsettledFailures(failures, user, records)].map(([key, failure]) => [
      key,
      { ...failure, unsure: false },
    ]),
  );
}

/**
 * Le compte est-il dans l'état demandé, par cette écriture ou par un autre appareil ? Jamais lu sur la
 * version : elle bouge aussi quand un autre réglage de la paire change, et la paire qu'on voulait couper
 * peut tourner encore.
 */
function isSettled(
  request: SaveRequest,
  user: AccountProfile | null,
  records: readonly PairRecord[],
): boolean {
  if (request.kind === 'exchange') {
    return (user?.tradingSettings?.[request.exchange]?.enabled === true) === request.enabled;
  }
  if (request.kind === 'new-pair') {
    const { exchange, pair } = request;
    return records.some((record) => record.exchange === exchange && record.name === pair.name);
  }
  const stored = records.find((record) => record.id === request.record.id);
  if (!stored) return true;
  switch (request.kind) {
    case 'switch':
      return (stored.enabled === true) === (request.pair.enabled === true);
    case 'content':
      return isSamePair(stored, request.pair);
    case 'removal':
      return false;
  }
}

/**
 * L'écriture à renvoyer, posée sur la paire que l'écran montre maintenant.
 *
 * - Un interrupteur se rejoue sur la paire actuelle, comme si on le touchait de nouveau.
 * - Une modification se rejoue telle quelle si seul l'interrupteur a bougé depuis, **en gardant
 *   l'interrupteur actuel** : une paire coupée entre-temps ne se rallume pas parce qu'on renvoie sa
 *   stratégie.
 * - Sinon la demande reste sur sa version : le compte la refuse, et l'écran montre ce qui diffère.
 */
export function rebasedWrite(request: PairWriteRequest, shown: PairRecord): PairWriteRequest {
  const { kind, record, pair } = request;
  if (shown.version === record.version) return request;
  if (kind === 'switch') {
    return { kind, record: shown, pair: { ...shown, enabled: pair.enabled } };
  }
  const switchUntouched = (pair.enabled === true) === (record.enabled === true);
  const onlySwitchMoved = isSamePair({ ...record, enabled: shown.enabled }, shown);
  return switchUntouched && onlySwitchMoved
    ? { kind, record: shown, pair: { ...pair, enabled: shown.enabled } }
    : request;
}

/** Ce qui n'a pas eu lieu, au participe, et où en est le compte quand il a refusé. */
function wording(request: SaveRequest): { name: string; done: string; unchanged: string } {
  switch (request.kind) {
    case 'exchange': {
      const name = request.exchange.charAt(0).toUpperCase() + request.exchange.slice(1);
      return { name, ...switchWording(request.enabled) };
    }
    case 'switch':
      return { name: request.record.name, ...switchWording(request.pair.enabled === true) };
    case 'content':
      return {
        name: request.record.name,
        done: 'changed',
        unchanged: 'The account does not hold this change.',
      };
    case 'removal':
      return {
        name: request.record.name,
        done: 'removed',
        unchanged: 'It is still on the account.',
      };
    case 'new-pair':
      // Rien à ajouter : un nom déjà pris se refuse aussi, et la paire est alors bien sur le compte.
      return { name: request.pair.name, done: 'added', unchanged: '' };
  }
}

function switchWording(enabled: boolean): { done: string; unchanged: string } {
  return enabled
    ? { done: 'turned on', unchanged: 'It is still disabled on the account.' }
    : { done: 'turned off', unchanged: 'It is still enabled on the account.' };
}

/** Le message : ce qui n'a pas eu lieu, puis pourquoi et où en est le compte. */
export function describeSaveFailure(failure: SaveFailure): { title: string; detail: string } {
  const { name, done, unchanged } = wording(failure.request);
  if (failure.unsure) {
    return {
      title: `No confirmation that ${name} was ${done}`,
      detail: `${failure.reason} The account may have saved it: trying again is safe.`,
    };
  }
  return {
    title: `${name} was not ${done}`,
    detail: `${failure.reason} ${unchanged}`.trim(),
  };
}
