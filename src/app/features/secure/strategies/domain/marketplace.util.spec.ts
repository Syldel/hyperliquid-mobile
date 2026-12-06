import { HttpErrorResponse } from '@angular/common/http';
import { publishedStrategy } from '../../../../shared/testing/fake-marketplace-api';
import type { StrategyDocument } from '../models/strategy-document.model';
import {
  describeImport,
  importAgainQuestion,
  importRefusalOf,
  listingMark,
} from './marketplace.util';

const http = (status: number, error: unknown = null) => new HttpErrorResponse({ status, error });
const listing = publishedStrategy({ version: 2 });

const copy = (version: number, publishedId = listing.publishedId): StrategyDocument => ({
  id: `st_${version}`,
  name: 'Breakout',
  block: { exitBehavior: 'NEVER' },
  createdAt: 1,
  updatedAt: 1,
  schemaVersion: 2,
  forkedFrom: { publishedId, version, name: 'Breakout', author: 'rabby_01' },
});

describe('importRefusalOf', () => {
  it('reads each refusal of the contract by its code', () => {
    expect(importRefusalOf(http(404, { code: 'UNKNOWN_PUBLISHED_STRATEGY' }))).toEqual({
      kind: 'gone',
    });
    expect(
      importRefusalOf(http(409, { code: 'STALE_PUBLISHED_VERSION', current: { version: 3 } })),
    ).toEqual({ kind: 'moved', version: 3 });
    expect(importRefusalOf(http(409, { code: 'STALE_VERSION', current: null }))).toEqual({
      kind: 'id-taken',
    });
    expect(importRefusalOf(http(409, { code: 'STRATEGY_LIBRARY_FULL', message: 'Full.' }))).toEqual(
      { kind: 'full', message: 'Full.' },
    );
    expect(importRefusalOf(http(401))).toEqual({ kind: 'unauthorized' });
  });

  // Un service plus ancien que la route répond 404 sans ce code : la fiche n'a pas disparu.
  it('does not take any 404 for a withdrawn strategy', () => {
    expect(importRefusalOf(http(404))).toMatchObject({ kind: 'failed', unsure: false });
  });

  it.each([
    ['no answer', http(0), true],
    ['a server error', http(503), true],
    ['an unknown error', new Error('boom'), true],
    ['a refused request', http(400, { code: 'INVALID_IMPORT_REQUEST', message: 'x' }), false],
  ])('knows whether the copy may exist after %s', (_, error, unsure) => {
    expect(importRefusalOf(error)).toMatchObject({ kind: 'failed', unsure });
  });
});

describe('describeImport', () => {
  it('says the copy is here, and that it is not proven', () => {
    expect(describeImport({ kind: 'imported' }, listing)).toEqual({
      message: '“Breakout” v2 is in your library. Backtest it before using it.',
      color: 'success',
    });
  });

  it('never claims "not imported" when the account may hold the copy', () => {
    const { message } = describeImport({ kind: 'failed', message: 'Down.', unsure: true }, listing);
    expect(message).toMatch(/^No confirmation/);
    expect(message).not.toContain('Not imported');
  });

  it('tells a device that has not joined the account how to get the copy', () => {
    expect(describeImport({ kind: 'on-account-only', joined: false }, listing).message).toContain(
      'tap Review in My strategies',
    );
    expect(describeImport({ kind: 'on-account-only', joined: true }, listing).message).toContain(
      'at the next sync',
    );
  });
});

describe('what the user already has', () => {
  const mine = { ...listing, source: { strategyId: 'st_mine', version: 4 } };
  const source: StrategyDocument = { ...copy(1), id: 'st_mine', forkedFrom: undefined };

  it('marks the copies by the version they came from, oldest first and once each', () => {
    expect(listingMark(listing, [copy(2), copy(1), copy(2)])).toBe('In your library: v1, v2');
  });

  it('marks nothing for a copy of another listing, whatever its name', () => {
    expect(listingMark(listing, [copy(2, 'pub_other')])).toBeNull();
    expect(importAgainQuestion(listing, [copy(2, 'pub_other')])).toBeNull();
  });

  it('marks the strategies the user published, and asks before copying one to itself', () => {
    expect(listingMark(mine, [source])).toBe('Published by you');
    expect(importAgainQuestion(mine, [source])).toContain('You published this strategy');
  });

  // La source supprimée, importer sa propre fiche est la façon de la retrouver : rien à demander.
  it('does not ask when the published source left the library', () => {
    expect(importAgainQuestion(mine, [])).toBeNull();
  });

  it('asks before a second copy, and says the first is left alone', () => {
    expect(importAgainQuestion(listing, [copy(1)])).toBe(
      'Your library already has a copy of v1. Import v2 as another strategy? Your copy is not changed.',
    );
  });
});
