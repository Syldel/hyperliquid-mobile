import { HttpErrorResponse } from '@angular/common/http';
import type { AccountProfile, PairRecord } from '@syldel/trading-shared-types';
import {
  describePairConflict,
  exchangeEntriesOf,
  sendablePair,
  staleConflictOf,
  unmigratedPairsOf,
  withRecord,
} from './pairs-view.util';

const record = (overrides: Partial<PairRecord> = {}): PairRecord => ({
  id: 'pr_0123456789abcdef01234567',
  exchange: 'hyperliquid',
  name: 'xyz:BRENTOIL',
  ratio: 5,
  enabled: true,
  interval: '240',
  strategy: {
    name: 'Basic HMA 9X21',
    shortname: 'advanced-rules',
    exitBehavior: 'STRATEGY_SIGNAL',
  },
  version: 3,
  createdAt: '2026-12-01T10:00:00.000Z',
  storedAt: '2026-12-01T11:00:00.000Z',
  ...overrides,
});

const user = (tradingSettings: AccountProfile['tradingSettings']): AccountProfile =>
  ({ tradingSettings }) as AccountProfile;

describe('exchangeEntriesOf', () => {
  it('lists the exchanges of the account, each with its pairs from the collection', () => {
    const btc = record({ id: 'pr_1', name: 'BTC' });
    const eth = record({ id: 'pr_2', name: 'ETH' });

    expect(
      exchangeEntriesOf(user({ hyperliquid: { enabled: true, pairs: [] } }), [btc, eth]),
    ).toEqual([
      { key: 'hyperliquid', onAccount: true, value: { enabled: true, pairs: [btc, eth] } },
    ]);
  });

  // Les paires viennent de la collection, avec leur version : celles que
  // `/auth/me` assemble n'en ont pas, et ne doivent pas doubler la liste.
  it('ignores the pairs /auth/me assembles, which carry no version', () => {
    const assembled = { name: 'BTC', ratio: 5, interval: '240' as const };
    expect(
      exchangeEntriesOf(user({ hyperliquid: { enabled: true, pairs: [assembled] } }), []),
    ).toEqual([{ key: 'hyperliquid', onAccount: true, value: { enabled: true, pairs: [] } }]);
  });

  it('keeps an exchange without pairs, so its switch stays on screen', () => {
    expect(exchangeEntriesOf(user({ hyperliquid: { enabled: false, pairs: [] } }), [])).toEqual([
      { key: 'hyperliquid', onAccount: true, value: { enabled: false, pairs: [] } },
    ]);
  });

  it('shows a pair whose exchange is gone from the account, without a switch', () => {
    const pair = record({ exchange: 'other' });
    expect(exchangeEntriesOf(user({}), [pair])).toEqual([
      { key: 'other', onAccount: false, value: { pairs: [pair] } },
    ]);
  });

  it('lists nothing before the account is loaded', () => {
    expect(exchangeEntriesOf(null, [])).toEqual([]);
  });
});

describe('unmigratedPairsOf', () => {
  it('names the pairs /auth/me still serves from the previous place', () => {
    const legacy = { name: 'ETH', ratio: 3, interval: '15' as const };
    expect(
      unmigratedPairsOf(user({ hyperliquid: { enabled: true, pairs: [legacy] } }), []),
    ).toEqual(['hyperliquid/ETH']);
  });

  it('finds none once every pair of /auth/me is in the collection', () => {
    const btc = record({ name: 'BTC' });
    expect(
      unmigratedPairsOf(user({ hyperliquid: { enabled: true, pairs: [{ ...btc }] } }), [btc]),
    ).toEqual([]);
  });

  it('finds none for an account not loaded yet', () => {
    expect(unmigratedPairsOf(null, [])).toEqual([]);
  });
});

describe('sendablePair', () => {
  // Le compte refuse un champ qu'il ne range pas (`UNKNOWN_FIELD`) : une paire
  // de l'écran porte son `id` et sa version, qui ne vont pas dans le corps.
  it('sends the fields of the pair only, never what the account alone writes', () => {
    const sent = sendablePair({ ...record(), ratio: 7 });
    expect(sent).toEqual({ ...record(), ratio: 7, ...withoutRecordFields() });
    for (const field of ['id', 'exchange', 'version', 'createdAt', 'storedAt']) {
      expect(sent).not.toHaveProperty(field);
    }
  });

  // Le compte retire la provenance d'une paire écrite sans elle (étape 5c2). Chaque geste de la
  // page — un interrupteur, un stop réglé — renvoie la paire entière : sans la provenance, il la
  // délierait de la bibliothèque sans que personne l'ait demandé.
  it('keeps the provenance, so that a toggle does not unlink the pair from the library', () => {
    const provenance = { strategyId: 'st_1', version: 3, name: 'Basic HMA 9X21' };
    expect(sendablePair({ ...record({ provenance }), enabled: false }).provenance).toEqual(
      provenance,
    );
  });
});

function withoutRecordFields() {
  return {
    id: undefined,
    exchange: undefined,
    version: undefined,
    createdAt: undefined,
    storedAt: undefined,
  };
}

describe('staleConflictOf', () => {
  const conflict = (body: unknown) => new HttpErrorResponse({ status: 409, error: body });

  it('returns what the account holds after a stale write', () => {
    const current = record({ version: 4 });
    expect(staleConflictOf(conflict({ code: 'STALE_VERSION', current }))).toEqual(current);
  });

  it('returns null for a pair deleted elsewhere', () => {
    expect(staleConflictOf(conflict({ code: 'STALE_VERSION', current: null }))).toBeNull();
  });

  it.each([
    ['another conflict', conflict({ code: 'PAIR_NAME_TAKEN', current: record() })],
    ['a refusal', new HttpErrorResponse({ status: 400, error: { code: 'INVALID_PAIR' } })],
    ['a network error', new HttpErrorResponse({ status: 0 })],
    ['a thrown error', new Error('boom')],
  ])('is not a conflict for %s', (_label, error) => {
    expect(staleConflictOf(error)).toBeUndefined();
  });
});

describe('describePairConflict', () => {
  const mine = record();

  it('says a deleted pair was deleted', () => {
    expect(describePairConflict(mine, null)).toEqual(['It was deleted on another device.']);
  });

  it('names each field that differs, with both values', () => {
    const theirs = record({ ratio: 7, interval: '15', enabled: false, version: 4 });
    expect(describePairConflict(mine, theirs)).toEqual([
      'Ratio: 7% on the account, 5% here.',
      'Interval: 15 on the account, 240 here.',
      'Disabled on the account, enabled here.',
    ]);
  });

  it('tells two strategies apart by name, and a changed one by its settings', () => {
    const renamed = record({ strategy: { ...mine.strategy!, name: 'Trend' } });
    expect(describePairConflict(mine, renamed)).toEqual([
      'Strategy: “Trend” on the account, “Basic HMA 9X21” here.',
    ]);

    const retuned = record({ strategy: { ...mine.strategy!, exitBehavior: 'NEVER' } });
    expect(describePairConflict(mine, retuned)).toEqual([
      'Strategy “Basic HMA 9X21”: its settings differ.',
    ]);
  });

  it('says so when nothing visible differs, rather than listing nothing', () => {
    expect(describePairConflict(mine, record({ version: 4 }))).toEqual([
      'Its content is the same as yours.',
    ]);
  });
});

describe('withRecord', () => {
  it('replaces the saved pair in place, leaving the others', () => {
    const a = record({ id: 'pr_a', name: 'A' });
    const b = record({ id: 'pr_b', name: 'B' });
    const savedA = { ...a, ratio: 9, version: 4 };
    expect(withRecord([a, b], savedA)).toEqual([savedA, b]);
  });
});
