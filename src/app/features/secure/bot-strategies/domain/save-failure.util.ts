import { HttpErrorResponse } from '@angular/common/http';
import type { AccountProfile, PairRecord } from '@syldel/trading-shared-types';
import { loadFailureReason } from '@shared/components/refreshable-layout/load-failure-reason';
import { asSentence, extractErrorMessage } from '@utils/hl-error.utils';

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
 * ============================================================================
 */

/** Ce qui n'a pas été enregistré, avec de quoi reconnaître à la relecture que le compte l'a pris. */
export type SaveTarget =
  | { kind: 'pair'; id: string; version: number }
  | { kind: 'new-pair'; exchange: string; name: string }
  | { kind: 'exchange'; exchange: string; enabled: boolean };

export type SaveAction = 'turn-on' | 'turn-off' | 'edit' | 'remove' | 'add';

export interface SaveFailure {
  target: SaveTarget;
  action: SaveAction;
  name: string;
  reason: string;
  /** Aucune réponse claire : le compte a **peut-être** enregistré. */
  unsure: boolean;
}

/** Une clé par endroit de l'écran : un nouvel essai remplace le message du précédent. */
export function saveTargetKey(target: SaveTarget): string {
  switch (target.kind) {
    case 'pair':
      return target.id;
    case 'new-pair':
      return `add:${target.exchange}:${target.name}`;
    case 'exchange':
      return `exchange:${target.exchange}`;
  }
}

export function saveFailureOf(
  attempt: Pick<SaveFailure, 'target' | 'action' | 'name'>,
  error: unknown,
): SaveFailure {
  // Seul un 4xx est un refus : le compte l'a rendu avant d'écrire. Une coupure, un 5xx ou une réponse
  // illisible ne disent pas ce qui s'est passé.
  const refused = error instanceof HttpErrorResponse && error.status >= 400 && error.status < 500;
  const unanswered = error instanceof HttpErrorResponse && !refused;
  return {
    ...attempt,
    reason: asSentence(
      unanswered ? loadFailureReason(error) : extractErrorMessage(error as HttpErrorResponse),
    ),
    unsure: !refused,
  };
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
    [...failures]
      .filter(([, failure]) => !isSettled(failure, user, records))
      .map(([key, failure]) => [key, { ...failure, unsure: false }]),
  );
}

/** Le compte est-il dans l'état demandé, que ce soit par cette écriture ou par un autre appareil ? */
function isSettled(
  { target, action }: SaveFailure,
  user: AccountProfile | null,
  records: readonly PairRecord[],
): boolean {
  switch (target.kind) {
    case 'pair': {
      const record = records.find(({ id }) => id === target.id);
      if (!record) return true;
      // L'état demandé se lit sur la paire : une version qui a bougé peut venir d'un autre appareil, et la
      // paire qu'on voulait couper tourner encore.
      if (action === 'turn-on') return record.enabled === true;
      if (action === 'turn-off') return record.enabled !== true;
      if (action === 'remove') return false;
      // Une modification prise a augmenté la version.
      return record.version !== target.version;
    }
    case 'new-pair':
      return records.some(
        (record) => record.exchange === target.exchange && record.name === target.name,
      );
    case 'exchange':
      return (user?.tradingSettings?.[target.exchange]?.enabled === true) === target.enabled;
  }
}

const UNCHANGED: Record<SaveAction, string> = {
  'turn-on': 'It is still disabled on the account.',
  'turn-off': 'It is still enabled on the account.',
  edit: 'The account still holds the previous settings.',
  remove: 'It is still on the account.',
  // Rien à ajouter : un nom déjà pris se refuse aussi, et la paire est alors bien sur le compte.
  add: '',
};

const DONE: Record<SaveAction, string> = {
  'turn-on': 'was turned on',
  'turn-off': 'was turned off',
  edit: 'was changed',
  remove: 'was removed',
  add: 'was added',
};

/** Le message : ce qui n'a pas eu lieu, puis pourquoi et où en est le compte. */
export function describeSaveFailure(failure: SaveFailure): { title: string; detail: string } {
  const { action, name, reason, unsure } = failure;
  if (unsure) {
    return {
      title: `No confirmation that ${name} ${DONE[action]}`,
      detail: `${reason} The account may hold either state: pull down to read it again.`,
    };
  }
  return {
    title: `${name} ${DONE[action].replace('was', 'was not')}`,
    detail: `${reason} ${UNCHANGED[action]}`.trim(),
  };
}
