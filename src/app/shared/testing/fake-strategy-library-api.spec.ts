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
 * l'origine d'une copie (contrats 0.46.0 et 0.47.0, `test/marketplace.e2e-spec.ts`
 * là-bas) : un double qui la perdrait, la laisserait poser ou changer ferait passer
 * en test une app que le compte refuse.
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

  /** Une copie importée : le compte l'a rangée en version 1, avec son origine. */
  async function copyStored(): Promise<FakeStrategyLibraryApi> {
    const api = new FakeStrategyLibraryApi();
    api.importElsewhere({ ...documentOf(), forkedFrom });
    return api;
  }

  it('serves an imported copy with its origin, field by field', async () => {
    const api = await copyStored();

    const [listed] = await firstValueFrom(api.list());

    expect(listed).toMatchObject({ version: 1, forkedFrom });
  });

  // Une copie de la marketplace naît de l'import, où le compte pose l'origine (0.47.0).
  it('refuses an origin in a new document with the 400 of the account, and stores nothing', async () => {
    const api = new FakeStrategyLibraryApi();

    const refused = await refusalOf(api, documentOf({ forkedFrom }), 0);

    expect(refused.status).toBe(400);
    expect(refused.error).toMatchObject({
      code: 'INVALID_STRATEGY_DOCUMENT',
      issues: [{ code: 'FORKED_FROM_SET_BY_ACCOUNT', field: 'document.forkedFrom' }],
    });
    expect(api.find('st_fake-origin')).toBeNull();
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
      issues: [{ code: 'FORKED_FROM_SET_BY_ACCOUNT', field: 'document.forkedFrom' }],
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

  it('fails a test that makes another device create a copy by a write', () => {
    const api = new FakeStrategyLibraryApi();

    expect(() => api.writeElsewhere(documentOf({ forkedFrom }))).toThrow(/would refuse this write/);
  });

  it('fails a test that imports under an id the account already holds', async () => {
    const api = await copyStored();

    expect(() => api.importElsewhere({ ...documentOf(), forkedFrom })).toThrow(
      /would refuse this import/,
    );
  });

  it('fails a test that makes another device change the origin', async () => {
    const api = await copyStored();

    expect(() =>
      api.writeElsewhere(documentOf({ forkedFrom: { ...forkedFrom, author: 'someone_else' } })),
    ).toThrow(/would refuse this write/);
  });
});
