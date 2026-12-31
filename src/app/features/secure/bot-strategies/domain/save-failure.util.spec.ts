import { HttpErrorResponse } from '@angular/common/http';
import type { AccountProfile } from '@syldel/trading-shared-types';
import { pairRecord } from '@shared/testing/fake-pairs-api';
import {
  describeSaveFailure,
  failuresAfterLoad,
  saveFailureOf,
  saveTargetKey,
  type SaveAction,
  type SaveFailure,
  type SaveTarget,
} from './save-failure.util';

/**
 * Ce que ce fichier garde : **un enregistrement qui n'a pas abouti reste dit, sans jamais affirmer ce qu'on
 * ignore.** Une paire qu'on croit coupée est une paire que le bot trade encore.
 */
const PAIR: SaveTarget = { kind: 'pair', id: 'pr_a', version: 3 };

const http = (status: number, message?: string) =>
  new HttpErrorResponse({ status, statusText: 'Error', error: message ? { message } : null });

const failure = (target: SaveTarget, action: SaveAction, unsure = true): SaveFailure => ({
  target,
  action,
  name: 'BTC',
  reason: 'No answer.',
  unsure,
});

describe('saveFailureOf', () => {
  const of = (error: unknown) =>
    saveFailureOf({ target: PAIR, action: 'turn-off', name: 'BTC' }, error);

  it.each([400, 404, 409, 422])('takes a %i for a refusal, with the reason of the account', (s) => {
    expect(of(http(s, 'The name is taken'))).toMatchObject({
      reason: 'The name is taken.',
      unsure: false,
    });
  });

  // Une réponse 200 illisible en est une aussi : l'écriture a eu lieu, sa réponse s'est perdue.
  it.each([0, 200, 500, 502, 503])('claims nothing about the account after a %i', (status) => {
    expect(of(http(status)).unsure).toBe(true);
  });

  it('says an unreachable service in plain words, without accusing the request', () => {
    expect(of(http(0)).reason).toBe('No connection, or the server did not answer.');
  });

  it('keeps the message of an error raised on the device', () => {
    expect(of(new Error('Something broke'))).toMatchObject({
      reason: 'Something broke.',
      unsure: true,
    });
  });
});

describe('failuresAfterLoad', () => {
  const after = (
    target: SaveTarget,
    action: SaveAction,
    records: ReturnType<typeof pairRecord>[],
    user: AccountProfile | null = null,
  ) => {
    const pending = failure(target, action);
    return [...failuresAfterLoad(new Map([[saveTargetKey(target), pending]]), user, records)].map(
      ([, kept]) => kept,
    );
  };
  const btc = (enabled: boolean, version = 3) =>
    pairRecord({ name: 'BTC', ratio: 10, interval: '60', enabled }, { id: 'pr_a', version });

  it('keeps a write the account did not take, now certain', () => {
    expect(after(PAIR, 'turn-off', [btc(true)])).toEqual([failure(PAIR, 'turn-off', false)]);
  });

  it('drops a switch the account did take', () => {
    expect(after(PAIR, 'turn-off', [btc(false, 4)])).toEqual([]);
    expect(after(PAIR, 'turn-on', [btc(true, 4)])).toEqual([]);
  });

  // Un autre appareil a changé le ratio : la version a bougé, et le bot trade toujours la paire.
  it('keeps a pair that should be off while another device changed it and left it on', () => {
    expect(after(PAIR, 'turn-off', [btc(true, 4)])).toHaveLength(1);
  });

  it('drops an edit once the version of the pair has moved', () => {
    expect(after(PAIR, 'edit', [btc(true, 3)])).toHaveLength(1);
    expect(after(PAIR, 'edit', [btc(true, 4)])).toEqual([]);
  });

  it('keeps a removal as long as the pair is on the account', () => {
    expect(after(PAIR, 'remove', [btc(true, 4)])).toHaveLength(1);
    expect(after(PAIR, 'remove', [])).toEqual([]);
  });

  it('drops an added pair once the account lists it on that exchange', () => {
    const target: SaveTarget = { kind: 'new-pair', exchange: 'hyperliquid', name: 'BTC' };

    expect(after(target, 'add', [])).toHaveLength(1);
    expect(after({ ...target, exchange: 'other' }, 'add', [btc(true)])).toHaveLength(1);
    expect(after(target, 'add', [btc(true)])).toEqual([]);
  });

  it('drops an exchange switch once the account holds the state asked for', () => {
    const target: SaveTarget = { kind: 'exchange', exchange: 'hyperliquid', enabled: false };
    const user = (enabled: boolean) =>
      ({ tradingSettings: { hyperliquid: { enabled, pairs: [] } } }) as unknown as AccountProfile;

    expect(after(target, 'turn-off', [], user(true))).toHaveLength(1);
    expect(after(target, 'turn-off', [], user(false))).toEqual([]);
  });
});

describe('describeSaveFailure', () => {
  it('says what did not happen and where the account stands', () => {
    expect(describeSaveFailure(failure(PAIR, 'turn-off', false))).toEqual({
      title: 'BTC was not turned off',
      detail: 'No answer. It is still enabled on the account.',
    });
  });

  it('says how to find out when nothing is known', () => {
    expect(describeSaveFailure(failure(PAIR, 'turn-off'))).toEqual({
      title: 'No confirmation that BTC was turned off',
      detail: 'No answer. The account may hold either state: pull down to read it again.',
    });
  });

  // « It is not on the account » serait faux : le compte refuse aussi un nom qu'il a déjà.
  it('does not claim that a refused pair is missing from the account', () => {
    expect(describeSaveFailure(failure(PAIR, 'add', false))).toEqual({
      title: 'BTC was not added',
      detail: 'No answer.',
    });
  });
});
