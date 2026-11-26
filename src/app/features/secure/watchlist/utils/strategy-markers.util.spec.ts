import type { HeldPosition } from './held-positions.util';
import { buildStrategyMarkers } from './strategy-markers.util';

function held(
  entryTime: number,
  exitTimes: number[] = [],
  side: HeldPosition['side'] = 'LONG',
): HeldPosition {
  return { side, entryTime, exitTimes, closedAt: exitTimes.at(-1) ?? null };
}

function layer(color: string, positions: HeldPosition[]) {
  return { color, positions };
}

describe('buildStrategyMarkers', () => {
  // Le côté est passé à la bande de positions : les marqueurs ne codent plus
  // que l'instant, avec position et forme qui se renforcent.
  it('encodes entry and exit by both position and shape, with the strategy colour', () => {
    const markers = buildStrategyMarkers([
      layer('#4dd0e1', [held(2000, [5000]), held(7000, [], 'SHORT')]),
    ]);

    expect(markers).toEqual([
      { time: 2, position: 'belowBar', color: '#4dd0e1', shape: 'arrowUp' },
      { time: 5, position: 'aboveBar', color: '#4dd0e1', shape: 'arrowDown' },
      { time: 7, position: 'belowBar', color: '#4dd0e1', shape: 'arrowUp' },
    ]);
  });

  // Une sortie par stop ou par palier n'a pas de signal : c'est ce que la
  // simulation a tenu qui se dessine, chaque sortie comprise.
  it('marks every exit of a position taken in several steps', () => {
    const markers = buildStrategyMarkers([layer('#111', [held(1000, [3000, 6000])])]);

    expect(markers.map((m) => [m.time, m.shape])).toEqual([
      [1, 'arrowUp'],
      [3, 'arrowDown'],
      [6, 'arrowDown'],
    ]);
  });

  it('carries no text at all', () => {
    const markers = buildStrategyMarkers([
      layer('#111', [held(1000)]),
      layer('#222', [held(2000, [], 'SHORT')]),
    ]);

    expect(markers.every((marker) => !('text' in marker))).toBe(true);
  });

  // lightweight-charts exige des marqueurs triés : deux stratégies entrelacées
  // produisent mécaniquement des temps désordonnés une fois concaténées.
  it('sorts the merged markers by time across strategies', () => {
    const markers = buildStrategyMarkers([
      layer('#111', [held(9000), held(1000)]),
      layer('#222', [held(5000), held(3000)]),
    ]);

    expect(markers.map((m) => m.time)).toEqual([1, 3, 5, 9]);
  });

  it('keeps each strategy its own colour', () => {
    const markers = buildStrategyMarkers([
      layer('#111', [held(1000)]),
      layer('#222', [held(2000)]),
    ]);

    expect(markers.map((m) => m.color)).toEqual(['#111', '#222']);
  });

  it('does not look at the side at all — the positions band carries it', () => {
    const short = buildStrategyMarkers([layer('#111', [held(1000, [], 'SHORT')])]);
    const long = buildStrategyMarkers([layer('#111', [held(1000, [], 'LONG')])]);

    expect(short).toEqual(long);
  });

  it('returns nothing for no layers, or for layers that held nothing', () => {
    expect(buildStrategyMarkers([])).toEqual([]);
    expect(buildStrategyMarkers([layer('#111', [])])).toEqual([]);
  });
});
