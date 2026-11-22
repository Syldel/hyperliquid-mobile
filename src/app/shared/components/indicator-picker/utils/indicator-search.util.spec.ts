import type { IndicatorMetadata } from '@syldel/trading-shared-types';
import { describe, expect, it } from 'vitest';
import { filterIndicators } from './indicator-search.util';

// Noms et libellés recopiés du catalogue servi par le bot (types partagés).
const meta = (name: string, label: string): IndicatorMetadata =>
  ({ name, label, overlay: true, parameters: [] }) as unknown as IndicatorMetadata;

const CATALOGUE = [
  meta('ema', 'Exponential Moving Average'),
  meta('hma', 'Hull Moving Average'),
  meta('rsi', 'Relative Strength Index'),
  meta('bb', 'Bollinger Bands'),
  meta('stochrsi', 'Stochastic RSI'),
  meta('sd', 'Standard Deviation'),
];

const names = (list: IndicatorMetadata[]) => list.map((m) => m.name);

describe('filterIndicators', () => {
  it('returns the whole catalogue for an empty or blank query', () => {
    expect(names(filterIndicators(CATALOGUE, ''))).toEqual(names(CATALOGUE));
    expect(names(filterIndicators(CATALOGUE, '   '))).toEqual(names(CATALOGUE));
  });

  it('matches the label, ignoring case', () => {
    expect(names(filterIndicators(CATALOGUE, 'BOLLINGER'))).toEqual(['bb']);
  });

  it('matches the technical name, which the label does not contain', () => {
    // « hma » n'est nulle part dans « Hull Moving Average ».
    expect(names(filterIndicators(CATALOGUE, 'hma'))).toEqual(['hma']);
  });

  it('requires every word, in any order', () => {
    expect(names(filterIndicators(CATALOGUE, 'rsi stoch'))).toEqual(['stochrsi']);
    expect(names(filterIndicators(CATALOGUE, 'moving hull'))).toEqual(['hma']);
  });

  it('ignores accents on both sides', () => {
    const accented = [meta('x', 'Moyenne mobile pondérée')];
    expect(names(filterIndicators(accented, 'ponderee'))).toEqual(['x']);
    expect(names(filterIndicators(CATALOGUE, 'éxponential'))).toEqual(['ema']);
  });

  it('keeps the catalogue order rather than ranking by relevance', () => {
    // « rsi » est le nom exact de l'un et une partie de l'autre : l'ordre du bot reste.
    expect(names(filterIndicators(CATALOGUE, 'rsi'))).toEqual(['rsi', 'stochrsi']);
  });

  it('returns nothing when no indicator matches', () => {
    expect(filterIndicators(CATALOGUE, 'vwap')).toEqual([]);
  });

  it('does not mutate the catalogue it is given', () => {
    const input = [...CATALOGUE];
    filterIndicators(input, 'bb');
    expect(names(input)).toEqual(names(CATALOGUE));
  });
});
