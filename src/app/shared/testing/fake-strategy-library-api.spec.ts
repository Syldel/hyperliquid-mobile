import { HttpErrorResponse } from '@angular/common/http';
import type {
  StrategyForkOrigin,
  StrategyLibraryDocument,
  StrategyLibraryRecord,
} from '@syldel/trading-shared-types';
import { firstValueFrom } from 'rxjs';
import { FakeStrategyLibraryApi } from './fake-strategy-library-api';

/**
 * Le double de la bibliothèque, éprouvé contre ce que `nest-mongo-user` fait de
 * l'origine d'une copie (contrat 0.46.0, `test/marketplace.e2e-spec.ts` là-bas) :
 * un double qui la perdrait ou la laisserait changer ferait passer en test une
 * app que le compte refuse.
 */
describe('FakeStrategyLibraryApi', () => {
  const forkedFrom: StrategyForkOrigin = {
    publishedId: 'pub_5b0e7c1a-2f3d-4e8b-9a6c-1d2e3f4a5b6c',
    version: 2,
    name: 'Basic HMA 9X21',
    author: 'rabby_01',
  };

  const documentOf = (
    overrides: Partial<StrategyLibraryDocument> = {},
  ): StrategyLibraryDocument => ({
    id: 'st_fake-origin',
    name: 'Basic HMA 9X21',
    block: { exitBehavior: 'STRATEGY_SIGNAL' },
    createdAt: 1_795_000_000_000,
    updatedAt: 1_795_000_100_000,
    schemaVersion: 2,
    ...overrides,
  });

  const write = (api: FakeStrategyLibraryApi, document: StrategyLibraryDocument, version: number) =>
    firstValueFrom(api.write(document, version));

  /** Le refus rendu par le double, ou un échec du test s'il a accepté. */
  async function refusalOf(
    api: FakeStrategyLibraryApi,
    document: StrategyLibraryDocument,
    version: number,
  ): Promise<HttpErrorResponse> {
    try {
      await write(api, document, version);
    } catch (error) {
      if (error instanceof HttpErrorResponse) return error;
      throw error;
    }
    throw new Error('The fake accepted a write the account refuses.');
  }

  async function copyStored(): Promise<FakeStrategyLibraryApi> {
    const api = new FakeStrategyLibraryApi();
    await write(api, documentOf({ forkedFrom }), 0);
    return api;
  }

  it('records the origin of a copy, field by field', async () => {
    const api = new FakeStrategyLibraryApi();

    const created = await write(api, documentOf({ forkedFrom }), 0);

    expect(created.forkedFrom).toEqual(forkedFrom);
  });

  it('keeps the origin when a replace omits it', async () => {
    const api = await copyStored();

    const renamed = await write(api, documentOf({ name: 'Renamed' }), 1);

    expect(renamed).toMatchObject({ version: 2, name: 'Renamed', forkedFrom });
  });

  it('refuses to change the origin with the 400 of the account, and stores nothing', async () => {
    const api = await copyStored();

    const refused = await refusalOf(
      api,
      documentOf({ name: 'Never stored', forkedFrom: { ...forkedFrom, version: 3 } }),
      1,
    );

    expect(refused.status).toBe(400);
    expect(refused.error).toMatchObject({
      code: 'INVALID_STRATEGY_DOCUMENT',
      issues: [{ code: 'FORKED_FROM_IMMUTABLE', field: 'document.forkedFrom' }],
    });
    expect(api.find('st_fake-origin')).toMatchObject({ version: 1, name: 'Basic HMA 9X21' });
  });

  it('refuses an origin added to a document stored without one', async () => {
    const api = new FakeStrategyLibraryApi();
    await write(api, documentOf(), 0);

    const refused = await refusalOf(api, documentOf({ forkedFrom }), 1);

    expect(refused.status).toBe(400);
    expect(api.find('st_fake-origin')).not.toHaveProperty('forkedFrom');
  });

  it('answers a stale replace with a conflict before judging its origin', async () => {
    const api = await copyStored();
    await write(api, documentOf(), 1);

    const refused = await refusalOf(
      api,
      documentOf({ forkedFrom: { ...forkedFrom, version: 3 } }),
      1,
    );

    expect(refused.status).toBe(409);
    expect((refused.error as { current: StrategyLibraryRecord }).current).toMatchObject({
      version: 2,
      forkedFrom,
    });
  });

  it('keeps the origin when another device writes the copy without it', async () => {
    const api = await copyStored();

    expect(api.writeElsewhere(documentOf({ name: 'Phone edit' }))).toMatchObject({
      version: 2,
      forkedFrom,
    });
  });

  it('fails a test that makes another device change the origin', async () => {
    const api = await copyStored();

    expect(() =>
      api.writeElsewhere(documentOf({ forkedFrom: { ...forkedFrom, author: 'someone_else' } })),
    ).toThrow(/would refuse this write/);
  });
});
