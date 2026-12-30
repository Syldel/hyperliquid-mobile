import type {
  FollowMode,
  LatentOrderEntry,
  ProtectiveOrderEntry,
  RuleNode,
} from '@syldel/trading-shared-types';
import type { StrategyBlock } from '../models/strategy-document.model';
import {
  latentRows,
  locateOrder,
  orderBarOf,
  orderPath,
  orderTitle,
  protectionRows,
} from './order-rows.util';

/**
 * Les ordres d'un côté, un par ligne : ce que la vue d'ensemble de l'éditeur montre sans ouvrir de
 * fiche. Le sens (`+` ou `−`) est celui que le bot applique : un signe faux ferait relire un stop
 * comme un objectif.
 */

const RSI_ABOVE: RuleNode = {
  type: 'comparison',
  left: { type: 'indicator', name: 'rsi', period: 14 },
  operator: 'GT',
  right: { type: 'number', value: 45 },
};

const latent = (rest: Partial<LatentOrderEntry> = {}): LatentOrderEntry => ({
  orderType: 'limit',
  anchor: { source: 'MARKET' },
  distance: { unit: 'ATR', value: 0.2 },
  sizePercent: 100,
  ...rest,
});

const protection = (
  tpsl: 'tp' | 'sl',
  rest: Partial<ProtectiveOrderEntry> = {},
): ProtectiveOrderEntry => ({
  tpsl,
  anchor: { source: 'ENTRY' },
  distance: { unit: 'ATR', value: 1 },
  sizePercent: 50,
  ...rest,
});

const block = (sides: Pick<StrategyBlock, 'long' | 'short'>): StrategyBlock => ({
  exitBehavior: 'STRATEGY_SIGNAL',
  ...sides,
});

describe('latentRows', () => {
  it('places a buy below its anchor and a sell above, with the condition that commands it', () => {
    const both = block({
      long: { latent: [latent({ condition: RSI_ABOVE })] },
      short: { latent: [latent()] },
    });

    expect(latentRows(both, 'long', {})[0]).toMatchObject({
      tag: 'Buy',
      share: '100%',
      price: 'Market price − 0.2×ATR',
      detail: 'if RSI(14) > 45',
    });
    expect(latentRows(both, 'short', {})[0]).toMatchObject({
      tag: 'Sell',
      price: 'Market price + 0.2×ATR',
      detail: '',
    });
  });

  // Le bot refuse tout autre type : il ne doit pas se lire comme un ordre limite ordinaire.
  it('says that an order that is not a limit order is refused', () => {
    const stored = latent({ orderType: 'market' as unknown as 'limit' });

    expect(latentRows(block({ long: { latent: [stored] } }), 'long', {})[0].detail).toBe(
      'stored as a market order, refused',
    );
  });
});

describe('protectionRows', () => {
  it('places a take profit and a stop on their own side of the anchor, for a long and a short', () => {
    const both = { protective: [protection('tp'), protection('sl')] };
    const prices = (side: 'long' | 'short') =>
      protectionRows(block({ [side]: both }), side, {}).map(({ tag, price }) => `${tag} ${price}`);

    expect(prices('long')).toEqual(['TP Entry price + 1×ATR', 'SL Entry price − 1×ATR']);
    expect(prices('short')).toEqual(['TP Entry price − 1×ATR', 'SL Entry price + 1×ATR']);
  });

  it('says how it follows its anchor, the default included', () => {
    const rows = protectionRows(
      block({
        long: {
          protective: [
            protection('sl'),
            protection('sl', {
              followMode: 'TIGHTEN_ONLY',
              boundedByEntry: true,
              condition: RSI_ABOVE,
            }),
            protection('sl', { followMode: 'SIDEWAYS' as FollowMode }),
          ],
        },
      }),
      'long',
      {},
    );

    expect(rows.map(({ detail }) => detail)).toEqual([
      'Fixed',
      'if RSI(14) > 45 · Tighten only · never past entry',
      'SIDEWAYS',
    ]);
  });

  it('keeps an order that is off in the list, and tells it apart', () => {
    const rows = protectionRows(
      block({ long: { protective: [protection('sl', { enabled: false }), protection('sl')] } }),
      'long',
      {},
    );

    expect(rows.map(({ on }) => on)).toEqual([false, true]);
  });
});

describe('orderBarOf', () => {
  const mixed = block({
    long: {
      protective: [
        protection('tp', { enabled: false }),
        protection('sl'),
        protection('tp', { sizePercent: 30 }),
        protection('tp', { sizePercent: 20 }),
      ],
    },
  });
  const at = (index: number) => orderBarOf(mixed, { side: 'long', list: 'protective', index });

  // Le rang dans la barre n'est pas celui de la liste : l'autre sorte et les éteints n'y sont pas.
  it('finds the segment of an order among those of its kind that are on', () => {
    expect(at(2)?.bar.kind).toBe('tp');
    expect([at(1)?.segment, at(2)?.segment, at(3)?.segment]).toEqual([0, 0, 1]);
  });

  it('has no segment for an order that is off, and nothing for one that is gone', () => {
    expect(at(0)?.segment).toBe(-1);
    expect(at(9)).toBeNull();
  });
});

describe('locateOrder', () => {
  const stored = block({
    long: { latent: [latent()] },
    short: { protective: [protection('sl'), protection('tp')] },
  });

  it('finds the order an issue of the bot points at, or into', () => {
    const ref = { side: 'short', list: 'protective', index: 1 } as const;

    expect(locateOrder(stored, orderPath(ref))).toEqual(ref);
    expect(locateOrder(stored, `${orderPath(ref)}.condition.conditions[0]`)).toEqual(ref);
    expect(orderTitle(stored, ref)).toBe('Short · Take profit #2');
  });

  it('finds nothing for a rule, a whole list, a removed order or an unreadable path', () => {
    for (const path of [
      'strategy.long.signals.entry.conditions[0]',
      'strategy.long.latent',
      'strategy.long.latent[1].sizePercent',
      'strategy.settings',
      '',
    ]) {
      expect(locateOrder(stored, path)).toBeNull();
    }
  });
});
