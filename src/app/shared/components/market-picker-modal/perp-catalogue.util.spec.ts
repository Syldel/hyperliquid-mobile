import type { HLPerpMarketInfo, HLPerpMeta } from '@syldel/hl-shared-types';
import { perpUniversesByDex, pickerMarkets, selectableHip3Dexes } from './perp-catalogue.util';

/**
 * Les formes ci-dessous recopient la réponse `allPerpMetas` mesurée le
 * 2026-11-22 : une meta par dex, **sans** `assetCtxs` à côté (contrairement à
 * l'exemple de la doc), `isDelisted` présent seulement sur les marchés morts.
 */
function market(name: string, isDelisted = false): HLPerpMarketInfo {
  return {
    name,
    szDecimals: 2,
    maxLeverage: 10,
    marginTableId: 10,
    ...(isDelisted && { isDelisted: true }),
  } as HLPerpMarketInfo;
}

function meta(...universe: HLPerpMarketInfo[]): HLPerpMeta {
  return { universe, marginTables: [], collateralToken: 0 } as HLPerpMeta;
}

describe('perpUniversesByDex', () => {
  it('files each entry under the dex its market names belong to', () => {
    const universes = perpUniversesByDex([
      meta(market('BTC'), market('ETH')),
      meta(market('xyz:AAPL')),
      meta(market('vntl:ROBOT', true)),
    ]);

    expect([...universes.keys()]).toEqual(['', 'xyz', 'vntl']);
    expect(universes.get('xyz')?.map((m) => m.name)).toEqual(['xyz:AAPL']);
  });

  it('does not rely on position: the dex comes from the names, whatever the order', () => {
    const universes = perpUniversesByDex([meta(market('io:OAI')), meta(market('BTC'))]);

    expect(universes.get('')?.[0].name).toBe('BTC');
    expect(universes.get('io')?.[0].name).toBe('io:OAI');
  });

  it('skips an empty universe, which names no dex and offers nothing', () => {
    expect([...perpUniversesByDex([meta(), meta(market('xyz:MU'))]).keys()]).toEqual(['xyz']);
  });

  it('refuses the documented [meta, assetCtxs] shape rather than reading no market from it', () => {
    // La doc montre cette forme ; le réseau ne la rend pas. Si un jour il la
    // rendait, un onglet HIP-3 vide sans un mot serait le pire des résultats.
    const documented = [[meta(market('BTC')), [{ markPx: '1' }]]] as unknown as HLPerpMeta[];

    expect(() => perpUniversesByDex(documented)).toThrow(/entry 0 has no universe/);
  });

  it('refuses an entry whose markets belong to two dexes', () => {
    expect(() => perpUniversesByDex([meta(market('xyz:AAPL'), market('para:TOTAL2'))])).toThrow(
      /entry 0 mixes markets of several dexes \(xyz, para\)/,
    );
  });

  it('refuses an entry that mixes main-dex and builder markets', () => {
    expect(() => perpUniversesByDex([meta(market('BTC'), market('xyz:AAPL'))])).toThrow(
      /\(main, xyz\)/,
    );
  });

  it('refuses a name that is not a perp at all', () => {
    expect(() => perpUniversesByDex([meta(market('@107'))])).toThrow(/non-perp/);
  });

  it('refuses two entries claiming the same dex', () => {
    expect(() => perpUniversesByDex([meta(market('xyz:AAPL')), meta(market('xyz:MU'))])).toThrow(
      /"xyz" is served twice/,
    );
  });

  it('refuses a reply that is not an array', () => {
    expect(() => perpUniversesByDex({} as unknown as HLPerpMeta[])).toThrow(/expected an array/);
  });
});

describe('selectableHip3Dexes', () => {
  it('keeps a dex with at least one live market, even among many delisted ones', () => {
    // `mkts` au relevé : 1 vivant sur 24.
    const universes = perpUniversesByDex([
      meta(market('mkts:US500', true), market('mkts:GOLD'), market('mkts:OIL', true)),
    ]);

    expect(selectableHip3Dexes(universes)).toEqual(['mkts']);
  });

  it('drops a dex whose markets are all delisted', () => {
    const universes = perpUniversesByDex([
      meta(market('xyz:AAPL')),
      meta(market('vntl:ROBOT', true), market('vntl:SPACEX', true)),
      meta(market('io:OAI')),
    ]);

    expect(selectableHip3Dexes(universes)).toEqual(['xyz', 'io']);
  });

  it('never lists the main dex, which has its own tab', () => {
    expect(selectableHip3Dexes(perpUniversesByDex([meta(market('BTC'))]))).toEqual([]);
  });
});

describe('pickerMarkets', () => {
  it('lists live markets first, then delisted ones, each in exchange order', () => {
    const universe = [market('A', true), market('B'), market('C', true), market('D')];

    expect(pickerMarkets(universe)).toEqual([
      { name: 'B', isDelisted: false },
      { name: 'D', isDelisted: false },
      { name: 'A', isDelisted: true },
      { name: 'C', isDelisted: true },
    ]);
  });

  it('returns nothing for a universe not loaded yet', () => {
    expect(pickerMarkets(undefined)).toEqual([]);
  });
});
