import type {
  BacktestCarriedPosition,
  BacktestExitLeg,
  BacktestOpenPosition,
  BacktestTrade,
} from '@syldel/trading-shared-types';
import { heldPositionsOf } from './held-positions.util';

/**
 * Ce que le chart dessine vient de ce que la simulation a tenu, jamais de la timeline des signaux :
 * une sortie par stop n'y a pas de signal, une entrée par un latent non plus.
 */

const leg = (time: number, fraction = 1): BacktestExitLeg => ({
  time,
  price: 100,
  fraction,
  reason: 'stop-loss',
  cause: { kind: 'protection', index: 0 },
  role: 'taker',
  decidedByConvention: false,
});

const trade = (entryTime: number, exits: BacktestExitLeg[]): BacktestTrade => ({
  side: 'LONG',
  entryTime,
  entryPrice: 100,
  entryKind: 'latent',
  entryCause: { kind: 'latent', index: 0 },
  entryRole: 'maker',
  size: 0.5,
  exits,
  exitTime: exits.at(-1)!.time,
  exitPrice: 100,
  grossReturnPercent: 0,
  netReturnPercent: 0,
  decidedByConvention: false,
});

const open = (entryTime: number, exits: BacktestExitLeg[] = []): BacktestOpenPosition => ({
  side: 'SHORT',
  entryTime,
  entryPrice: 100,
  entryKind: 'signal',
  // Ce module ne lit pas pourquoi une position est entrée ou sortie.
  entryCause: { kind: 'signal', branches: null },
  size: 1,
  exits,
  remaining: 1 - exits.reduce((sum, l) => sum + l.fraction, 0),
  markTime: null,
  markPrice: null,
  unrealizedGrossPercent: null,
  unrealizedNetPercent: null,
});

const carried = (entryTime: number, exitTime: number | null): BacktestCarriedPosition => ({
  side: 'LONG',
  entryTime,
  entryPrice: 100,
  exitTime,
  exitPrice: exitTime === null ? null : 101,
});

const report = (parts: {
  trades?: BacktestTrade[];
  openPositions?: BacktestOpenPosition[];
  carriedIn?: BacktestCarriedPosition[];
}) => ({
  trades: parts.trades ?? [],
  openPositions: parts.openPositions ?? [],
  carriedIn: parts.carriedIn ?? [],
});

describe('heldPositionsOf', () => {
  it('reads a closed trade from its entry to its last exit, with every exit candle', () => {
    expect(
      heldPositionsOf(report({ trades: [trade(100, [leg(200, 0.5), leg(400, 0.5)])] })),
    ).toEqual([{ side: 'LONG', entryTime: 100, exitTimes: [200, 400], closedAt: 400 }]);
  });

  // Deux paliers pris dans la même bougie : une seule flèche, le marqueur ne dit que l'instant.
  it('gives one exit time to two steps taken in the same candle', () => {
    const [position] = heldPositionsOf(
      report({ trades: [trade(100, [leg(300, 0.5), leg(300, 0.5)])] }),
    );

    expect(position.exitTimes).toEqual([300]);
  });

  it('leaves a position still open at the end open, partial exits included', () => {
    expect(heldPositionsOf(report({ openPositions: [open(500, [leg(600, 0.25)])] }))).toEqual([
      { side: 'SHORT', entryTime: 500, exitTimes: [600], closedAt: null },
    ]);
  });

  it('draws a position carried in from before the window, closed or not', () => {
    expect(heldPositionsOf(report({ carriedIn: [carried(10, 150), carried(20, null)] }))).toEqual([
      { side: 'LONG', entryTime: 10, exitTimes: [150], closedAt: 150 },
      { side: 'LONG', entryTime: 20, exitTimes: [], closedAt: null },
    ]);
  });

  it('merges the three lists in the order of their entries', () => {
    const positions = heldPositionsOf(
      report({
        trades: [trade(300, [leg(350)])],
        openPositions: [open(900)],
        carriedIn: [carried(10, 120)],
      }),
    );

    expect(positions.map((p) => p.entryTime)).toEqual([10, 300, 900]);
  });

  it('returns nothing for a report that held nothing', () => {
    expect(heldPositionsOf(report({}))).toEqual([]);
  });
});
