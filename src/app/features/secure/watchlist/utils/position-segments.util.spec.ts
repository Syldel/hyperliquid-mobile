import type { HeldPosition } from './held-positions.util';
import { buildPositionBars, buildPositionSegments } from './position-segments.util';

function held(
  side: HeldPosition['side'],
  entryTime: number,
  closedAt: number | null,
): HeldPosition {
  return { side, entryTime, exitTimes: closedAt === null ? [] : [closedAt], closedAt };
}

describe('buildPositionSegments', () => {
  it('runs a position from its entry to its last exit', () => {
    expect(buildPositionSegments([held('LONG', 100, 300)])).toEqual([
      { side: 'LONG', from: 100, to: 300 },
    ]);
  });

  // La position encore ouverte du rapport, rendue visible sur le chart.
  it('leaves a position still open at the end open', () => {
    expect(buildPositionSegments([held('SHORT', 100, null)])).toEqual([
      { side: 'SHORT', from: 100, to: null },
    ]);
  });

  it('orders the positions by their entry', () => {
    const segments = buildPositionSegments([held('SHORT', 500, 600), held('LONG', 100, 200)]);

    expect(segments.map((s) => s.from)).toEqual([100, 500]);
  });

  it('returns nothing for no position', () => {
    expect(buildPositionSegments([])).toEqual([]);
  });
});

describe('buildPositionBars', () => {
  const colors = { long: '#0f0', short: '#f00', overlap: '#fa0' };
  const candles = [1000, 2000, 3000, 4000, 5000];

  it('fills every candle covered by a segment, in seconds', () => {
    const bars = buildPositionBars([{ side: 'LONG', from: 2000, to: 4000 }], candles, 0, colors);

    expect(bars).toEqual([
      { time: 2, value: 0.8, color: '#0f0' },
      { time: 3, value: 0.8, color: '#0f0' },
    ]);
  });

  // La position est refermée à cet instant : la colorer la ferait courir trop loin.
  it('excludes the exit candle', () => {
    const bars = buildPositionBars([{ side: 'LONG', from: 1000, to: 3000 }], candles, 0, colors);
    expect(bars.map((b) => b.time)).toEqual([1, 2]);
  });

  it('runs an open segment to the last candle', () => {
    const bars = buildPositionBars([{ side: 'SHORT', from: 4000, to: null }], candles, 0, colors);
    expect(bars.map((b) => b.time)).toEqual([4, 5]);
  });

  it('colours by side', () => {
    const bars = buildPositionBars([{ side: 'SHORT', from: 1000, to: 3000 }], candles, 0, colors);
    expect(bars.every((b) => b.color === '#f00')).toBe(true);
  });

  // Le bot ne tient qu'une position par paire : là où le simulateur tient les
  // deux, la bande doit le montrer au lieu de n'en dessiner qu'un.
  it('marks the candles where long and short are both open, and only those', () => {
    const bars = buildPositionBars(
      [
        { side: 'LONG', from: 1000, to: 4000 },
        { side: 'SHORT', from: 2000, to: null },
      ],
      candles,
      0,
      colors,
    );

    expect(bars.map((b) => [b.time, b.color])).toEqual([
      [1, '#0f0'],
      [2, '#fa0'],
      [3, '#fa0'],
      [4, '#f00'],
      [5, '#f00'],
    ]);
  });

  // Sortir du long et entrer short à la même bougie, c'est ce que le bot sait
  // faire. Même règle que le rapport : la bougie de sortie ne compte pas.
  it('does not mark a reversal on the same candle as an overlap', () => {
    const bars = buildPositionBars(
      [
        { side: 'LONG', from: 1000, to: 3000 },
        { side: 'SHORT', from: 3000, to: 5000 },
      ],
      candles,
      0,
      colors,
    );

    expect(bars.map((b) => b.color)).toEqual(['#0f0', '#0f0', '#f00', '#f00']);
  });

  it('places each strategy on its own row', () => {
    const segment = [{ side: 'LONG' as const, from: 1000, to: 3000 }];
    expect(buildPositionBars(segment, candles, 2, colors)[0].value).toBe(2.8);
  });

  it('leaves flat candles out entirely', () => {
    const bars = buildPositionBars([{ side: 'LONG', from: 3000, to: 4000 }], candles, 0, colors);
    expect(bars).toHaveLength(1);
  });

  it('handles unordered candle times', () => {
    const bars = buildPositionBars(
      [{ side: 'LONG', from: 1000, to: 4000 }],
      [3000, 1000, 2000],
      0,
      colors,
    );
    expect(bars.map((b) => b.time)).toEqual([1, 2, 3]);
  });
});
