import type { StrategyBlock } from '../models/strategy-document.model';
import { closingRule, strategyReadback } from './strategy-readback.util';

const CLOSE = { type: 'price', field: 'close' };
const EMA_21 = { type: 'indicator', name: 'ema', period: 21 };
const group = (...conditions: unknown[]) => ({ type: 'logical', operator: 'AND', conditions });
const above = { type: 'cross', left: CLOSE, right: EMA_21, direction: 'UP' };
const below = { type: 'cross', left: CLOSE, right: EMA_21, direction: 'DOWN' };

/** Le cast tient au JSON : ces blocs sont écrits comme ils se collent. */
function blockOf(sides: Record<string, unknown>): StrategyBlock {
  return { exitBehavior: 'STRATEGY_SIGNAL', ...sides } as unknown as StrategyBlock;
}

const allLinesOf = (sides: Record<string, unknown>) =>
  strategyReadback(blockOf(sides)).flatMap((side) =>
    side.lines.map((line) => `${line.label}: ${line.text}`),
  );

/** Sans la ligne qui dit l'absence de stop : elle a son propre test. */
const linesOf = (sides: Record<string, unknown>) =>
  allLinesOf(sides).filter((line) => !line.includes('None active'));

/**
 * Ce que l'app a compris, relu en clair. Aucun contrôle ne peut savoir qu'on voulait 21 et pas 9 :
 * chaque valeur qui décide d'un ordre doit donc se lire ici, défauts compris.
 */
describe('strategyReadback', () => {
  it('reads the rules of a side in full', () => {
    const long = { signals: { enabled: true, entry: group(above), exit: group(below) } };

    expect(linesOf({ long })).toEqual([
      'Entry: close crosses above EMA(21)',
      'Exit: close crosses below EMA(21)',
    ]);
  });

  // L'arbre du builder résume un groupe profond en « 3 conditions ». Ici, rien ne se résume.
  it('never sums up a nested group', () => {
    const nested = group(above, group(below, group(above, group(below, above))));

    expect(linesOf({ long: { signals: { enabled: true, entry: nested } } })[0]).not.toMatch(
      /\d+ conditions/,
    );
  });

  it('names the parameters of an indicator that has several', () => {
    const bands = { type: 'indicator', name: 'bb', stdDev: 2, period: 20, subField: 'upper' };
    const entry = group({ type: 'cross', left: CLOSE, right: bands, direction: 'UP' });

    expect(linesOf({ long: { signals: { enabled: true, entry } } })[0]).toBe(
      'Entry: close crosses above BB(stdDev 2, period 20).upper',
    );
  });

  // Sans sortie, les règles sortent dès que l'entrée cesse d'être vraie : un défaut qui décide.
  it('says when a missing exit closes the position', () => {
    expect(linesOf({ long: { signals: { enabled: true, entry: group(above) } } })[1]).toBe(
      'Exit: No exit rules: on the first candle where the entry is no longer true',
    );
  });

  it('marks a side whose rules are off', () => {
    const [side] = strategyReadback(
      blockOf({ short: { signals: { enabled: false, entry: group(above), exit: group(below) } } }),
    );

    expect(side?.title).toBe('Short, rules off');
  });

  it('writes the price of each order as the bot computes it, on both sides', () => {
    const orders = {
      latent: [
        {
          orderType: 'limit',
          anchor: { source: 'EXPRESSION', expression: EMA_21 },
          distance: { unit: 'ATR', value: 1.5 },
          sizePercent: 50,
        },
      ],
      protective: [
        {
          tpsl: 'sl',
          anchor: { source: 'ENTRY' },
          distance: { unit: 'PERCENT', value: 2 },
          sizePercent: 100,
          followMode: 'TIGHTEN_ONLY',
        },
        {
          tpsl: 'tp',
          anchor: { source: 'MARKET' },
          distance: { unit: 'ATR', value: 3 },
          sizePercent: 60,
        },
      ],
    };

    expect(linesOf({ long: orders })).toEqual([
      'Limit buy #1: 50% of the allocation at EMA(21) − 1.5×ATR',
      'Stop loss #1: 100% of the position at Entry price − 2%. Tighten only — may move toward the price',
      'Take profit #2: 60% of the position at Market price + 3×ATR. Fixed — computed once, at entry',
    ]);
    expect(linesOf({ short: orders })).toEqual([
      'Limit sell #1: 50% of the allocation at EMA(21) + 1.5×ATR',
      'Stop loss #1: 100% of the position at Entry price + 2%. Tighten only — may move toward the price',
      'Take profit #2: 60% of the position at Market price − 3×ATR. Fixed — computed once, at entry',
    ]);
  });

  it('says what holds an order back: off, a condition, its place at entry', () => {
    const order = {
      tpsl: 'sl',
      enabled: false,
      anchor: { source: 'ENTRY' },
      distance: { unit: 'ATR', value: 2 },
      sizePercent: 100,
      followMode: 'FREE',
      boundedByEntry: true,
      condition: above,
    };

    const [line] = linesOf({ long: { protective: [order] } });

    expect(line).toContain('Off: ');
    expect(line).toContain('only while close crosses above EMA(21)');
    expect(line).toContain('Never moves past where it was at entry');
  });

  // Une protection oubliée est valide : seule son absence, écrite, la fait remarquer.
  it('says when no active stop loss limits the loss of a side', () => {
    const order = { anchor: { source: 'ENTRY' }, distance: { unit: 'ATR', value: 2 } };
    const stop = { ...order, tpsl: 'sl', sizePercent: 100 };
    const target = { ...order, tpsl: 'tp', sizePercent: 100 };
    const none = 'Stop loss: None active: no order would limit the loss of a short position';

    for (const protective of [undefined, [], [target], [{ ...stop, enabled: false }]]) {
      expect(allLinesOf({ short: { protective } })).toContain(none);
    }
    expect(allLinesOf({ short: { protective: [target, stop] } })).not.toContain(none);
  });

  it('has nothing to read back from an empty draft', () => {
    expect(strategyReadback(blockOf({}))).toEqual([]);
  });
});

describe('closingRule', () => {
  const rules = { signals: { enabled: true, entry: group(above), exit: group(below) } };

  it('says when a signal closes a position', () => {
    expect(closingRule(blockOf({ long: rules }), 'long')).toMatch(
      /^A signal closes a long position when .+\.$/,
    );
  });

  it('says when nothing but a protection does', () => {
    const block = { ...blockOf({ long: rules }), exitBehavior: 'NEVER' } as StrategyBlock;

    expect(closingRule(block, 'long')).toBe(
      'No signal closes a long position: only a protection, or closing it yourself.',
    );
  });
});
