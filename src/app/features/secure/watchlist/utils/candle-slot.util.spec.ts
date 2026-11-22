import { candleSlot } from './candle-slot.util';

const MIN = 60_000;
const at = (h: number, m: number, s = 0) => Date.UTC(2026, 10, 22, h, m, s);
// Des bougies 5m jusqu'à celle de 15:15, la dernière chargée lors de l'incident du 2026-11-22.
const FIVE_MIN = [at(15, 0), at(15, 5), at(15, 10), at(15, 15)];

describe('candleSlot', () => {
  // Le TP de `xyz:ANT`, posé à 15:19:12 : l'arrondi visait 15:20, qui n'existait pas encore.
  it('puts a time in the candle that contains it, never in the next one', () => {
    expect(candleSlot(FIVE_MIN, 5 * MIN, at(15, 19, 12))).toEqual({
      kind: 'candle',
      t: at(15, 15),
    });
    expect(candleSlot(FIVE_MIN, 5 * MIN, at(15, 7, 31))).toEqual({ kind: 'candle', t: at(15, 5) });
  });

  it('puts a time after the last loaded candle on the right, not the left', () => {
    expect(candleSlot(FIVE_MIN, 5 * MIN, at(15, 20))).toEqual({ kind: 'after' });
  });

  it('puts a time before the first loaded candle on the left', () => {
    expect(candleSlot(FIVE_MIN, 5 * MIN, at(14, 59, 59))).toEqual({ kind: 'before' });
  });

  it('takes the candle opening at that very time', () => {
    expect(candleSlot(FIVE_MIN, 5 * MIN, at(15, 10))).toEqual({ kind: 'candle', t: at(15, 10) });
  });

  // Un marché HIP-3 sans échange n'a pas de bougie : on reste sur la dernière qui existe.
  it('falls back to the last candle before a gap in the series', () => {
    const gap = [at(15, 0), at(15, 15)];
    expect(candleSlot(gap, 5 * MIN, at(15, 7))).toEqual({ kind: 'candle', t: at(15, 0) });
  });

  it('has nothing to point at without candles', () => {
    expect(candleSlot([], 5 * MIN, at(15, 7))).toEqual({ kind: 'before' });
  });
});
