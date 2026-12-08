import { HttpErrorResponse } from '@angular/common/http';
import type { StrategyValidationResult } from '@syldel/trading-shared-types';
import { publishedStrategy } from '../../../../shared/testing/fake-marketplace-api';
import type { StrategyDocument } from '../models/strategy-document.model';
import type { LibraryEntry } from './library-state.util';
import {
  botObjection,
  changedSince,
  describeRefusal,
  publishObstacle,
  publishQuestion,
  publishRefusalOf,
  unpublishQuestion,
} from './publishing.util';

const document: StrategyDocument = {
  id: 'st_1',
  name: 'Breakout',
  description: 'Buys a breakout.',
  block: { exitBehavior: 'STRATEGY_SIGNAL' },
  createdAt: 1,
  updatedAt: 1,
  schemaVersion: 2,
};
const entry: LibraryEntry = { document, base: 3, pending: 'none' };
const listing = publishedStrategy({ version: 2, source: { strategyId: 'st_1', version: 3 } });

describe('publishObstacle', () => {
  it('lets through what the user saw and the account holds', () => {
    const synced = { ...entry, document: { ...document, updatedAt: 9 } };
    expect(publishObstacle(document, synced)).toBeNull();
  });

  it.each<[string, LibraryEntry | undefined, RegExp]>([
    ['deleted elsewhere', undefined, /deleted on another device/],
    [
      'changed elsewhere',
      { ...entry, document: { ...document, description: 'Other' } },
      /changed on another device/,
    ],
    ['not sent yet', { ...entry, pending: 'write' }, /not on your account yet/],
    ['never stored by the account', { ...entry, base: 0 }, /not on your account yet/],
  ])('stops a strategy %s', (_, stored, reason) => {
    expect(publishObstacle(document, stored)).toMatch(reason);
  });
});

describe('changedSince', () => {
  it.each<[string, Partial<LibraryEntry>, boolean]>([
    ['is false at the published version', {}, false],
    ['is true at a later version', { base: 4 }, true],
    ['is true with an edit not sent yet', { pending: 'write' }, true],
  ])('%s', (_, change, changed) => {
    expect(changedSince({ ...entry, ...change }, listing)).toBe(changed);
  });
});

describe('botObjection', () => {
  const issue = (message: string) => ({ code: 'X', path: 'strategy', message });
  const result = (valid: boolean, ...messages: string[]) =>
    ({ valid, issues: messages.map(issue) }) as unknown as StrategyValidationResult;

  it('has none when the bot accepts the rules', () => {
    expect(botObjection(result(true))).toBeNull();
  });

  it('gives the first reason, and how many follow', () => {
    expect(botObjection(result(false, 'Unknown indicator.', 'B', 'C'))).toBe(
      'the bot refuses its rules. Unknown indicator. (and 2 more)',
    );
  });

  // Un proxy ou un bot plus ancien peut répondre 200 sans verdict : ce n'est pas un accord.
  it('takes an answer without a verdict as a refusal', () => {
    expect(botObjection({} as StrategyValidationResult)).toBe('the bot did not accept its rules.');
    expect(botObjection(null as unknown as StrategyValidationResult)).not.toBeNull();
  });
});

describe('the questions', () => {
  it('says who will see a first publication, and under which name', () => {
    expect(publishQuestion(document, undefined, 'rabby_01').split('\n')).toEqual([
      'Every account will see its rules and its description, and can import it.',
      'It carries your account name, rabby_01.',
      'The bot accepts its rules. That says nothing about its results.',
    ]);
  });

  it('says which version is replaced', () => {
    expect(publishQuestion(document, listing, undefined)).toContain(
      'It replaces v2 in the marketplace. Copies already imported do not change.\nIt carries your account name.',
    );
  });

  // Publier sous son nom le travail d'un autre doit se voir avant, pas après.
  it('names the author of the strategy a copy comes from', () => {
    const forkedFrom = { publishedId: 'pub_a', version: 1, name: 'Trend', author: 'someone' };
    expect(publishQuestion({ ...document, forkedFrom }, undefined, 'rabby_01')).toContain(
      'It comes from “Trend” by someone.',
    );
  });

  it('warns before withdrawing the strategy of somebody else', () => {
    expect(unpublishQuestion(listing)).not.toContain('not by you');
    expect(unpublishQuestion(publishedStrategy())).toContain(
      'It was published by rabby_01, not by you.',
    );
  });
});

describe('publishRefusalOf', () => {
  const refusal = (status: number, body: unknown = null) =>
    publishRefusalOf(new HttpErrorResponse({ status, error: body }));

  it.each([
    [409, 'STALE_VERSION', 'stale'],
    [403, 'PERMISSION_REQUIRED', 'forbidden'],
    [404, 'UNKNOWN_PUBLISHED_STRATEGY', 'gone'],
    [401, undefined, 'unauthorized'],
  ])('reads %i %s as %s', (status, code, kind) => {
    expect(refusal(status, { code }).kind).toBe(kind);
  });

  it.each(['DESCRIPTION_REQUIRED', 'PUBLISH_CONFLICT'])(
    'keeps the sentence of the account for %s',
    (code) => {
      expect(refusal(409, { code, message: 'Nothing published: because.' })).toEqual({
        kind: 'failed',
        message: 'Nothing published: because.',
        unsure: false,
      });
    },
  );

  // Une URL mal réglée répond aussi 404 ou 403 : ce n'est ni une fiche retirée, ni un droit refusé.
  it.each([403, 404])('does not read a bare %i as an answer of the marketplace', (status) => {
    expect(refusal(status)).toMatchObject({ kind: 'failed', unsure: false });
  });

  it.each([0, 500, 502])('does not know what a %i did', (status) => {
    expect(refusal(status)).toMatchObject({ kind: 'failed', unsure: true });
    expect(describeRefusal(refusal(status), 'Breakout', 'published')).toMatch(
      /^No confirmation that “Breakout” was published\./,
    );
  });
});
