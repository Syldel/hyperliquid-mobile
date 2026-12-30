import type {
  IExchangeStrategy,
  LatentOrderEntry,
  LogicalGroup,
  ProtectiveOrderEntry,
} from '@syldel/trading-shared-types';
import { distancesLabel, shareBarLayout, sharesLabel, sideOverviews } from './side-overview.util';

/**
 * Ce que la carte d'une paire et la vue d'ensemble du builder montrent d'un côté. L'enjeu : un ordre
 * que le bot ne posera pas, ou pas toujours, ne doit jamais se lire comme un ordre posé.
 */

const RULES: LogicalGroup = { type: 'logical', operator: 'AND', conditions: [] };

const LATENT: LatentOrderEntry = {
  orderType: 'limit',
  anchor: { source: 'MARKET' },
  distance: { unit: 'ATR', value: 0.2 },
  sizePercent: 100,
};

const protection = (
  tpsl: 'tp' | 'sl',
  sizePercent: number,
  value: number,
  rest: Partial<ProtectiveOrderEntry> = {},
): ProtectiveOrderEntry => ({
  tpsl,
  anchor: { source: 'ENTRY' },
  distance: { unit: 'ATR', value },
  sizePercent,
  ...rest,
});

const barsOf = (side: IExchangeStrategy['long']) =>
  sideOverviews({ long: side })[0]?.bars.map(({ label, shares, detail }) => [
    label,
    shares,
    detail,
  ]);

describe('sideOverviews', () => {
  it('gives one bar per kind of order, latent entries first, then TP and SL', () => {
    expect(
      barsOf({
        latent: [{ ...LATENT, condition: RULES }],
        protective: [
          protection('sl', 50, 1.1),
          protection('tp', 50, 0.5),
          protection('tp', 50, 1),
          protection('sl', 50, 0.4, { condition: RULES }),
        ],
      }),
    ).toEqual([
      ['Latents', '100% if', '100% if · 0.2×ATR'],
      ['TP', '2 × 50%', '2 × 50% · 0.5 / 1×ATR'],
      ['SL', '50% + 50% if', '50% + 50% if · 1.1 / 0.4×ATR'],
    ]);
  });

  // Le bot ne pose pas un ordre éteint : lui donner un segment annoncerait une position couverte
  // qui ne l'est pas. Le taire ferait croire qu'il n'existe plus.
  it('leaves an order switched off out of the bar, and says it', () => {
    const [side] = sideOverviews({
      long: { protective: [protection('sl', 50, 1), protection('sl', 50, 2, { enabled: false })] },
    });

    expect(side.bars[0].orders).toEqual([{ percent: 50, conditional: false }]);
    expect(side.bars[0].shares).toBe('50% · 1 off');
    expect(side.bars[0].detail).toBe('50% · 1×ATR · 1 off');
  });

  it('keeps the bar of a kind whose orders are all off, empty', () => {
    const off = { enabled: false };

    expect(barsOf({ protective: [protection('sl', 100, 1, off)] })).toEqual([['SL', 'off', 'off']]);
    expect(
      barsOf({
        latent: [
          { ...LATENT, ...off },
          { ...LATENT, ...off },
        ],
      }),
    ).toEqual([['Latents', '2 off', '2 off']]);
  });

  it('tells rules that are on, off, and a side that has none', () => {
    const rulesOn = (side: IExchangeStrategy['long']) => sideOverviews({ short: side })[0].rulesOn;

    expect(rulesOn({ signals: { enabled: true, entry: RULES } })).toBe(true);
    expect(rulesOn({ signals: { enabled: false, entry: RULES } })).toBe(false);
    expect(rulesOn({ protective: [protection('sl', 100, 1)] })).toBeNull();
  });

  it('skips a side that carries nothing', () => {
    expect(sideOverviews({ long: { latent: [], protective: [] }, short: {} })).toEqual([]);
    expect(sideOverviews(undefined)).toEqual([]);
  });

  it('keeps long before short, each in its color', () => {
    const side = { signals: { enabled: true, entry: RULES } };

    expect(sideOverviews({ short: side, long: side }).map((s) => [s.label, s.tone])).toEqual([
      ['Long', 'success'],
      ['Short', 'danger'],
    ]);
  });
});

describe('sharesLabel', () => {
  const order = (percent: number, conditional = false) => ({ percent, conditional });

  // « 50 + 50% if » laissait deviner laquelle des deux parts attendait une condition.
  it('puts "if" on the very share that waits for a condition', () => {
    expect(sharesLabel([order(50, true), order(50)])).toBe('50% if + 50%');
    expect(sharesLabel([order(50), order(50, true)])).toBe('50% + 50% if');
  });

  it('counts equal orders only when they follow one another', () => {
    expect(sharesLabel([order(100, true), order(100, true)])).toBe('2 × 100% if');
    expect(sharesLabel([order(25), order(50), order(25)])).toBe('25% + 50% + 25%');
  });
});

describe('distancesLabel', () => {
  it('writes a unit once when every distance has it', () => {
    expect(
      distancesLabel([
        { unit: 'PERCENT', value: 1 },
        { unit: 'PERCENT', value: 2.5 },
      ]),
    ).toBe('1 / 2.5%');
  });

  it('keeps each unit when they differ', () => {
    expect(
      distancesLabel([
        { unit: 'ATR', value: 1 },
        { unit: 'PERCENT', value: 2 },
      ]),
    ).toBe('1×ATR / 2%');
  });

  // Le bot lève sur une distance absente et ne pose alors aucune protection de la paire.
  it('never hides a missing distance behind the unit of the others', () => {
    expect(distancesLabel([{ unit: 'ATR', value: 1 }, undefined])).toBe('1×ATR / no distance');
    expect(distancesLabel([{ unit: 'ATR' }, { unit: 'ATR', value: 1 }])).toBe(
      'no distance / 1×ATR',
    );
  });

  it('shows the code of a unit this build does not know', () => {
    expect(
      distancesLabel([
        { unit: 'TICKS', value: 3 },
        { unit: 'TICKS', value: 4 },
      ]),
    ).toBe('3 / 4 TICKS');
  });
});

describe('shareBarLayout', () => {
  const order = (percent: number, conditional = false) => ({ percent, conditional });

  it('leaves the free part empty', () => {
    expect(shareBarLayout([order(30)])).toEqual({
      segments: [{ grow: 30, conditional: false }],
      free: 70,
      limitAt: null,
    });
    expect(shareBarLayout([])).toEqual({ segments: [], free: 100, limitAt: null });
  });

  it('does not mark 100% when the orders just reach it', () => {
    expect(shareBarLayout([order(50), order(50)])).toMatchObject({ free: 0, limitAt: null });
  });

  // Deux ordres de 100 % : la barre double, et le trait tombe entre les deux. Ramener chacun à la
  // moitié sans le dire se lirait 50 % + 50 %.
  it('marks where 100% falls when the orders go beyond', () => {
    expect(shareBarLayout([order(100, true), order(100, true)])).toMatchObject({
      free: 0,
      limitAt: 50,
    });
  });
});
