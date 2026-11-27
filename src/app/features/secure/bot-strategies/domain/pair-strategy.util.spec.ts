import type {
  LatentOrderEntry,
  LogicalGroup,
  ProtectiveOrderEntry,
} from '@syldel/trading-shared-types';
import { envelopeOf, pairStrategyOf, type PairStrategyEnvelope } from './pair-strategy.util';

/**
 * La stratégie d'une paire, assemblée d'une enveloppe (le choix de stratégie) et d'un bloc (la
 * copie éditée dans le builder). Trois appelants la partagent — la modale de paire, le builder en
 * mode copie, la page — : ce qui est gardé ici, c'est que le bot juge exactement ce qui
 * s'enregistrera.
 */
const ABOVE_100: LogicalGroup = {
  type: 'logical',
  operator: 'AND',
  conditions: [
    {
      type: 'comparison',
      left: { type: 'price', field: 'close' },
      operator: 'GT',
      right: { type: 'number', value: 100 },
    },
  ],
};

const EMPTY: LogicalGroup = { type: 'logical', operator: 'AND', conditions: [] };

const STOP: ProtectiveOrderEntry = {
  tpsl: 'sl',
  anchor: { source: 'ENTRY' },
  distance: { unit: 'ATR', value: 1.5 },
  sizePercent: 100,
};

const LATENT: LatentOrderEntry = {
  orderType: 'limit',
  anchor: { source: 'MARKET' },
  distance: { unit: 'ATR', value: 1 },
  sizePercent: 50,
};

const RULES: PairStrategyEnvelope = { name: 'Advanced Logical Rules', shortname: 'advanced-rules' };

describe('pairStrategyOf', () => {
  it('takes its name and shortname from the envelope, and the exit behaviour from the block', () => {
    const strategy = pairStrategyOf(
      { ...RULES, description: 'Trees of logical conditions' },
      { exitBehavior: 'NEVER', long: { signals: { enabled: true, entry: ABOVE_100 } } },
      true,
    );

    expect(strategy).toEqual({
      name: 'Advanced Logical Rules',
      shortname: 'advanced-rules',
      description: 'Trees of logical conditions',
      exitBehavior: 'NEVER',
      long: { signals: { enabled: true, entry: ABOVE_100 } },
    });
  });

  it('keeps the latents and protections of each side', () => {
    const strategy = pairStrategyOf(
      RULES,
      {
        exitBehavior: 'STRATEGY_SIGNAL',
        long: { signals: { enabled: true, entry: ABOVE_100 }, latent: [LATENT] },
        short: { protective: [STOP] },
      },
      true,
    );

    expect(strategy.long?.latent).toEqual([LATENT]);
    expect(strategy.short).toEqual({ protective: [STOP] });
  });

  // Éteindre un côté ne doit pas effacer ses règles : on les rallume plus tard.
  it('keeps a side switched off, with its rules', () => {
    const strategy = pairStrategyOf(
      RULES,
      { exitBehavior: 'STRATEGY_SIGNAL', long: { signals: { enabled: false, entry: ABOVE_100 } } },
      true,
    );

    expect(strategy.long?.signals).toEqual({ enabled: false, entry: ABOVE_100 });
  });

  // `SIGNALS_ON_CODED_STRATEGY` : le bot refuse des signaux sur une stratégie codée. Ceux d'une
  // stratégie à règles choisie avant partent ; les ordres, eux, sont la paire et restent.
  it('drops the signals for a coded strategy, and keeps the orders', () => {
    const strategy = pairStrategyOf(
      { name: 'Oracle Flow Reversion', shortname: 'oracle-flow-reversion' },
      {
        exitBehavior: 'STRATEGY_SIGNAL',
        long: { signals: { enabled: true, entry: ABOVE_100 }, protective: [STOP] },
      },
      false,
    );

    expect(strategy.long).toEqual({ protective: [STOP] });
  });

  it('prunes an empty branch, as saving a document does', () => {
    const strategy = pairStrategyOf(
      RULES,
      {
        exitBehavior: 'STRATEGY_SIGNAL',
        long: { signals: { enabled: true, entry: ABOVE_100, exit: EMPTY } },
      },
      true,
    );

    expect(strategy.long?.signals).toEqual({ enabled: true, entry: ABOVE_100 });
  });

  // Un objet vide n'est pas un réglage : l'écrire ferait lire au bot des paramètres qui n'existent pas.
  it('writes the settings only when there are some', () => {
    const block = { exitBehavior: 'NEVER' as const, long: { protective: [STOP] } };

    expect(pairStrategyOf({ ...RULES, settings: { lookback: 20 } }, block, false).settings).toEqual(
      { lookback: 20 },
    );
    expect('settings' in pairStrategyOf({ ...RULES, settings: {} }, block, false)).toBe(false);
  });
});

describe('envelopeOf', () => {
  it('gives back what pairStrategyOf needs to rebuild the same strategy', () => {
    const stored = pairStrategyOf(
      {
        name: 'Oracle Flow Reversion',
        shortname: 'oracle-flow-reversion',
        description: 'Coded',
        settings: { lookback: 20 },
      },
      { exitBehavior: 'NEVER', long: { latent: [LATENT], protective: [STOP] } },
      false,
    );

    expect(pairStrategyOf(envelopeOf(stored), stored, false)).toEqual(stored);
  });

  it('leaves out a description and settings the strategy does not have', () => {
    expect(
      envelopeOf({ name: 'Breakout', shortname: 'advanced-rules', exitBehavior: 'NEVER' }),
    ).toEqual({ name: 'Breakout', shortname: 'advanced-rules' });
  });
});
