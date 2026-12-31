import { HttpErrorResponse } from '@angular/common/http';
import type { AccountProfile, PairDocument } from '@syldel/trading-shared-types';
import { pairRecord } from '@shared/testing/fake-pairs-api';
import {
  describeSaveFailure,
  failuresAfterLoad,
  rebasedWrite,
  saveFailureOf,
  saveRequestKey,
  type PairWriteRequest,
  type SaveFailure,
  type SaveRequest,
} from './save-failure.util';

/**
 * Ce que ce fichier garde : **un enregistrement qui n'a pas abouti reste dit, sans jamais affirmer ce qu'on
 * ignore.** Une paire qu'on croit coupée est une paire que le bot trade encore.
 */
const btc = (patch: Partial<PairDocument> = {}, version = 3) =>
  pairRecord(
    { name: 'BTC', ratio: 10, interval: '60', enabled: true, ...patch },
    { id: 'pr_a', version },
  );
const OFF: PairWriteRequest = { kind: 'switch', record: btc(), pair: btc({ enabled: false }) };
const ON: PairWriteRequest = { kind: 'switch', record: btc({ enabled: false }), pair: btc() };
const EDIT: PairWriteRequest = { kind: 'content', record: btc(), pair: btc({ ratio: 15 }) };
const REMOVAL: SaveRequest = { kind: 'removal', record: btc() };
const ADD: SaveRequest = { kind: 'new-pair', exchange: 'hyperliquid', pair: btc() };

const http = (status: number, message?: string) =>
  new HttpErrorResponse({ status, statusText: 'Error', error: message ? { message } : null });

const failure = (request: SaveRequest, unsure = true): SaveFailure => ({
  request,
  reason: 'No answer.',
  unsure,
  retryable: true,
});

describe('saveFailureOf', () => {
  const of = (error: unknown) => saveFailureOf(OFF, error);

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

describe('saveRequestKey', () => {
  // Un interrupteur qui réussit n'efface pas la stratégie qui attend d'être renvoyée.
  it('tells apart what was asked of one pair, and groups two tries of the same thing', () => {
    expect(new Set([OFF, EDIT, REMOVAL].map(saveRequestKey)).size).toBe(3);
    expect(saveRequestKey(OFF)).toBe(saveRequestKey(ON));
  });
});

describe('failuresAfterLoad', () => {
  const after = (
    request: SaveRequest,
    records: ReturnType<typeof pairRecord>[],
    user: AccountProfile | null = null,
  ) => [
    ...failuresAfterLoad(
      new Map([[saveRequestKey(request), failure(request)]]),
      user,
      records,
    ).values(),
  ];

  it('keeps a write the account did not take, now certain', () => {
    expect(after(OFF, [btc()])).toEqual([failure(OFF, false)]);
  });

  it('drops a switch the account did take', () => {
    expect(after(OFF, [btc({ enabled: false }, 4)])).toEqual([]);
    expect(after(ON, [btc({}, 4)])).toEqual([]);
  });

  // Un autre appareil a changé le ratio : la version a bougé, et le bot trade toujours la paire.
  it('keeps a pair that should be off while another device changed it and left it on', () => {
    expect(after(OFF, [btc({ ratio: 20 }, 4)])).toHaveLength(1);
  });

  it('drops an edit once the account holds it, whatever the order of its keys', () => {
    const { ratio, ...rest } = btc({ ratio: 15 }, 4);
    expect(after(EDIT, [{ ratio, ...rest }])).toEqual([]);
  });

  // Une version de plus ne prouve rien : c'est peut-être l'interrupteur, et la modification serait perdue.
  it('keeps an edit when the pair moved for another reason', () => {
    expect(after(EDIT, [btc({ enabled: false }, 4)])).toHaveLength(1);
  });

  it('keeps a removal as long as the pair is on the account', () => {
    expect(after(REMOVAL, [btc({}, 4)])).toHaveLength(1);
    expect(after(REMOVAL, [])).toEqual([]);
  });

  it('drops an added pair once the account lists it on that exchange', () => {
    expect(after(ADD, [])).toHaveLength(1);
    expect(after({ ...ADD, exchange: 'other' }, [btc()])).toHaveLength(1);
    expect(after(ADD, [btc()])).toEqual([]);
  });

  it('drops an exchange switch once the account holds the state asked for', () => {
    const request: SaveRequest = { kind: 'exchange', exchange: 'hyperliquid', enabled: false };
    const user = (enabled: boolean) =>
      ({ tradingSettings: { hyperliquid: { enabled, pairs: [] } } }) as unknown as AccountProfile;

    expect(after(request, [], user(true))).toHaveLength(1);
    expect(after(request, [], user(false))).toEqual([]);
  });
});

describe('rebasedWrite', () => {
  it('sends the same request as long as the pair has not moved', () => {
    expect(rebasedWrite(EDIT, btc())).toBe(EDIT);
  });

  it('switches the pair as it is now, and touches nothing else', () => {
    const shown = btc({ ratio: 20 }, 5);
    const { record, pair } = rebasedWrite(OFF, shown);

    expect(record).toBe(shown);
    expect(pair).toMatchObject({ ratio: 20, enabled: false });
  });

  it('keeps the current switch when only the switch moved since the edit', () => {
    const shown = btc({ enabled: false }, 4);
    const { record, pair } = rebasedWrite(EDIT, shown);

    expect(record).toBe(shown);
    expect(pair).toMatchObject({ ratio: 15, enabled: false });
  });

  // Partie sur sa version d'origine, la demande est refusée par le compte : l'écran montre ce qui diffère.
  it.each([
    ['something else moved too', EDIT, btc({ enabled: false, interval: '240' }, 4)],
    [
      'the edit had set the switch itself',
      { ...EDIT, record: btc({ enabled: false }) },
      btc({ ratio: 10 }, 4),
    ],
  ])('leaves the choice to the user when %s', (_case, request, shown) => {
    expect(rebasedWrite(request, shown)).toBe(request);
  });
});

describe('describeSaveFailure', () => {
  it('says what did not happen and where the account stands', () => {
    expect(describeSaveFailure(failure(OFF, false))).toEqual({
      title: 'BTC was not turned off',
      detail: 'No answer. It is still enabled on the account.',
    });
  });

  it('claims nothing about the account when nothing is known', () => {
    expect(describeSaveFailure(failure(OFF))).toEqual({
      title: 'No confirmation that BTC was turned off',
      detail: 'No answer. The account may have saved it: trying again is safe.',
    });
  });

  // « It is not on the account » serait faux : le compte refuse aussi un nom qu'il a déjà.
  it('does not claim that a refused pair is missing from the account', () => {
    expect(describeSaveFailure(failure(ADD, false))).toEqual({
      title: 'BTC was not added',
      detail: 'No answer.',
    });
  });
});
