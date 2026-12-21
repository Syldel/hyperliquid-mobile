import type { HttpErrorResponse } from '@angular/common/http';
import { MAX_CHART_LAYOUTS } from '@syldel/trading-shared-types';
import { firstValueFrom } from 'rxjs';
import {
  WATCHLIST_ITEM_SCHEMA_VERSION,
  type WatchlistItem,
} from '../../features/secure/watchlist/models/watchlist-item.model';
import { FakeChartLayoutApi } from './fake-chart-layout-api';

/**
 * Le faux compte des charts, éprouvé sur les cas de `test/charts.e2e-spec.ts` de `nest-mongo-user` :
 * un faux qui se tromperait ferait passer la synchronisation sur un compte qui n'existe pas.
 */
describe('FakeChartLayoutApi', () => {
  let api: FakeChartLayoutApi;
  const chart = (coin: string, interval: WatchlistItem['interval'] = '4h'): WatchlistItem => ({
    coin,
    interval,
    addedAt: 1,
    updatedAt: 2,
    schemaVersion: WATCHLIST_ITEM_SCHEMA_VERSION,
    layout: { activeIndicators: [], strategyRefs: [], expressionRefs: [] },
  });
  const refusal = async (call: Promise<unknown>) => {
    const error = (await call.then(
      () => null,
      (caught: unknown) => caught,
    )) as HttpErrorResponse;
    return { status: error.status, ...(error.error as Record<string, unknown>) };
  };

  beforeEach(() => {
    api = new FakeChartLayoutApi();
  });

  it('creates at version 1, and refuses a second creation of the same pair with what it holds', async () => {
    const created = await firstValueFrom(api.write(chart('BTC'), 0));
    expect(created).toMatchObject({ coin: 'BTC', version: 1, deletedAt: null });

    expect(await refusal(firstValueFrom(api.write(chart('BTC', '1d'), 0)))).toMatchObject({
      status: 409,
      code: 'STALE_VERSION',
      message: 'The BTC chart changed elsewhere: the account holds version 1.',
      current: created,
    });
  });

  it('replaces only at the version it holds', async () => {
    await firstValueFrom(api.write(chart('BTC'), 0));

    expect(await firstValueFrom(api.write(chart('BTC', '1d'), 1))).toMatchObject({
      interval: '1d',
      version: 2,
    });
    expect(await refusal(firstValueFrom(api.write(chart('BTC'), 1)))).toMatchObject({
      status: 409,
      code: 'STALE_VERSION',
    });
    expect(await refusal(firstValueFrom(api.write(chart('ETH'), 3)))).toMatchObject({
      status: 409,
      current: null,
    });
  });

  it('leaves a trace on removal, gives it back when removed again, and lets a write revive it', async () => {
    await firstValueFrom(api.write(chart('xyz:BRENTOIL'), 0));

    const trace = await firstValueFrom(api.remove('xyz:BRENTOIL', 1));
    expect(trace).toMatchObject({ version: 2, deletedAt: expect.any(String) as unknown });
    expect(await firstValueFrom(api.remove('xyz:BRENTOIL', 2))).toEqual(trace);
    expect(await refusal(firstValueFrom(api.write(chart('xyz:BRENTOIL'), 0)))).toMatchObject({
      message:
        'The xyz:BRENTOIL chart was removed from the watchlist elsewhere: the account holds its trace, version 2.',
    });
    expect(await firstValueFrom(api.write(chart('xyz:BRENTOIL'), 2))).toMatchObject({
      version: 3,
      deletedAt: null,
    });
  });

  it('refuses a creation past the limit, traces included, but a pair it holds first as a conflict', async () => {
    for (let i = 0; i < MAX_CHART_LAYOUTS; i += 1) {
      api.writeElsewhere(chart(`C${i}`));
    }

    expect(await refusal(firstValueFrom(api.write(chart('ETH'), 0)))).toMatchObject({
      status: 409,
      code: 'CHART_LAYOUTS_FULL',
    });
    expect(await refusal(firstValueFrom(api.write(chart('C0'), 0)))).toMatchObject({
      status: 409,
      code: 'STALE_VERSION',
    });
  });

  it('refuses what the contract refuses', async () => {
    expect(
      await refusal(firstValueFrom(api.write({ ...chart('BTC'), coin: '' }, 0))),
    ).toMatchObject({ status: 400, code: 'INVALID_CHART_LAYOUT' });
    expect(await refusal(firstValueFrom(api.remove('BTC', 0)))).toMatchObject({
      status: 400,
      code: 'INVALID_CHART_LAYOUT',
    });
  });
});
