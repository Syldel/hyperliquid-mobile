import type {
  IExchangeStrategy,
  LatentOrderEntry,
  LogicalGroup,
  ProtectiveOrderEntry,
} from '@syldel/trading-shared-types';
import {
  activeLatentsLine,
  activeProtectionsLine,
  composeSides,
  hasAnyProtectionBlock,
  latentStates,
  protectionSummary,
  ruleStates,
  sideProtections,
  sideRulesOf,
  sideSignalsActive,
  withSideLatents,
  withSideProtections,
} from './strategy-sides.util';

/**
 * Le pont entre la stratégie d'une paire, rangée par côté depuis
 * trading-shared-types 0.36.0, et ce que la modale de paire, celle des
 * protections et la liste en lisent ou y écrivent.
 */

const ENTRY: LogicalGroup = { type: 'logical', operator: 'AND', conditions: [] };
const EXIT: LogicalGroup = { type: 'logical', operator: 'OR', conditions: [] };

const stop = (value: number): ProtectiveOrderEntry => ({
  tpsl: 'sl',
  anchor: { source: 'ENTRY' },
  distance: { unit: 'ATR', value },
  sizePercent: 100,
});

const LATENT: LatentOrderEntry = {
  orderType: 'limit',
  anchor: { source: 'MARKET' },
  distance: { unit: 'ATR', value: 1 },
  sizePercent: 50,
};

const strategy = (sides: Pick<IExchangeStrategy, 'long' | 'short'>): IExchangeStrategy => ({
  name: 'Breakout',
  shortname: 'advanced-rules',
  exitBehavior: 'STRATEGY_SIGNAL',
  ...sides,
});

describe('sideRulesOf', () => {
  // Le builder édite les règles d'un côté éteint comme celles d'un côté
  // allumé : les perdre à la réouverture les effacerait au prochain
  // enregistrement.
  it('gives the rules of every side, enabled or not, without the flag', () => {
    expect(
      sideRulesOf(
        strategy({
          long: { signals: { enabled: true, entry: ENTRY, exit: EXIT } },
          short: { signals: { enabled: false, entry: ENTRY } },
        }),
      ),
    ).toEqual({ long: { entry: ENTRY, exit: EXIT }, short: { entry: ENTRY } });
  });

  it('gives no rules for a side without signals, or without a strategy', () => {
    expect(sideRulesOf(strategy({ long: { protective: [stop(1)] } }))).toEqual({});
    expect(sideRulesOf(undefined)).toEqual({});
  });
});

describe('sideSignalsActive', () => {
  it('is true only for signals explicitly enabled', () => {
    const s = strategy({
      long: { signals: { enabled: true, entry: ENTRY } },
      short: { signals: { enabled: false, entry: ENTRY } },
    });

    expect(sideSignalsActive(s, 'long')).toBe(true);
    expect(sideSignalsActive(s, 'short')).toBe(false);
    expect(sideSignalsActive(strategy({}), 'long')).toBe(false);
  });
});

describe('composeSides', () => {
  const previous = strategy({
    long: { signals: { enabled: true, entry: EXIT }, latent: [LATENT], protective: [stop(1)] },
    short: { protective: [stop(3)] },
  });

  it('takes the signals from the rules, with the switch of each side', () => {
    const sides = composeSides({
      rules: { long: { entry: ENTRY }, short: { entry: ENTRY } },
      active: { long: true, short: false },
      previous: undefined,
    });

    expect(sides.long?.signals).toEqual({ enabled: true, entry: ENTRY });
    expect(sides.short?.signals).toEqual({ enabled: false, entry: ENTRY });
  });

  // Ils appartiennent à la paire : choisir d'autres règles ne doit pas effacer
  // en silence les TP/SL et les latents réglés ailleurs.
  it('carries the latents and protections of each side over from the previous strategy', () => {
    const sides = composeSides({
      rules: { long: { entry: ENTRY } },
      active: { long: true, short: true },
      previous,
    });

    expect(sides.long).toEqual({
      signals: { enabled: true, entry: ENTRY },
      latent: [LATENT],
      protective: [stop(1)],
    });
    expect(sides.short).toEqual({ protective: [stop(3)] });
  });

  it('keeps the latents and protections of a coded strategy, which has no rules', () => {
    const sides = composeSides({ rules: null, active: { long: true, short: true }, previous });

    expect(sides.long).toEqual({ latent: [LATENT], protective: [stop(1)] });
    expect(sides.short).toEqual({ protective: [stop(3)] });
  });

  it('leaves out a side that carries nothing', () => {
    const sides = composeSides({
      rules: { long: { entry: ENTRY } },
      active: { long: true, short: true },
      previous: undefined,
    });

    expect('short' in sides).toBe(false);
  });
});

describe('withSideProtections', () => {
  const base = strategy({
    long: { signals: { enabled: true, entry: ENTRY }, protective: [stop(1)] },
  });

  it('replaces the protections of one side and leaves the rest alone', () => {
    const updated = withSideProtections(base, 'long', [stop(2)]);

    expect(updated.long).toEqual({
      signals: { enabled: true, entry: ENTRY },
      protective: [stop(2)],
    });
    expect(updated.exitBehavior).toBe('STRATEGY_SIGNAL');
  });

  // Une liste vide et une liste absente ne disent pas la même chose au bot.
  it('writes an empty list as empty, and removes the block on undefined', () => {
    expect(withSideProtections(base, 'long', []).long?.protective).toEqual([]);
    expect(withSideProtections(base, 'long', undefined).long).toEqual({
      signals: { enabled: true, entry: ENTRY },
    });
  });

  it('removes a side left with nothing, and creates one that did not exist', () => {
    const onlyProtected = strategy({ short: { protective: [stop(3)] } });

    expect('short' in withSideProtections(onlyProtected, 'short', undefined)).toBe(false);
    expect(withSideProtections(base, 'short', [stop(3)]).short).toEqual({
      protective: [stop(3)],
    });
  });

  it('does not touch the strategy it is given', () => {
    withSideProtections(base, 'long', undefined);

    expect(base.long?.protective).toEqual([stop(1)]);
  });
});

describe('withSideLatents', () => {
  const base = strategy({
    long: { signals: { enabled: true, entry: ENTRY }, latent: [LATENT], protective: [stop(1)] },
  });

  it('replaces the latent entries of one side and leaves its protections alone', () => {
    const other = { ...LATENT, sizePercent: 30 };

    expect(withSideLatents(base, 'long', [other]).long).toEqual({
      signals: { enabled: true, entry: ENTRY },
      latent: [other],
      protective: [stop(1)],
    });
  });

  it('removes the list on undefined, and a side left with nothing', () => {
    expect('latent' in withSideLatents(base, 'long', undefined).long!).toBe(false);
    const onlyLatent = strategy({ short: { latent: [LATENT] } });
    expect('short' in withSideLatents(onlyLatent, 'short', undefined)).toBe(false);
  });
});

describe('ruleStates', () => {
  it('says which sides have their rules on, and which have them off', () => {
    expect(
      ruleStates(
        strategy({
          long: { signals: { enabled: true, entry: ENTRY } },
          short: { signals: { enabled: false, entry: ENTRY } },
        }),
      ),
    ).toEqual([
      { label: 'Long on', tone: 'success', active: true },
      { label: 'Short off', tone: 'danger', active: false },
    ]);
  });

  it('says nothing of a side without rules, or of a coded strategy', () => {
    expect(ruleStates(strategy({ long: { protective: [stop(1)] } }))).toEqual([]);
    expect(ruleStates(undefined)).toEqual([]);
  });
});

describe('latentStates', () => {
  const OFF: LatentOrderEntry = { ...LATENT, enabled: false };

  it('counts the active latent entries of each side that carries some', () => {
    expect(
      latentStates(strategy({ long: { latent: [LATENT] }, short: { latent: [LATENT, LATENT] } })),
    ).toEqual([
      { label: 'Long 1', tone: 'success', active: true },
      { label: 'Short 2', tone: 'danger', active: true },
    ]);
  });

  // Le bot ne pose pas un latent éteint : le compter annoncerait un ordre qui ne viendra pas.
  it('tells the ones switched off apart, and a side where all are off', () => {
    expect(
      latentStates(
        strategy({ long: { latent: [LATENT, OFF, LATENT] }, short: { latent: [OFF, OFF] } }),
      ),
    ).toEqual([
      { label: 'Long 2 of 3', tone: 'success', active: true },
      { label: 'Short off', tone: 'danger', active: false },
    ]);
  });

  it('says nothing of a side without latent entry', () => {
    expect(latentStates(strategy({ long: { latent: [] }, short: {} }))).toEqual([]);
    expect(latentStates(undefined)).toEqual([]);
  });
});

describe('protectionSummary', () => {
  // Le cas de toute paire migrée : l'ancienne liste unique, recopiée des deux
  // côtés. La répéter doublerait chaque carte sans rien apprendre.
  it('folds two identical sides into one row', () => {
    expect(
      protectionSummary(
        strategy({ long: { protective: [stop(1)] }, short: { protective: [stop(1)] } }),
      ),
    ).toEqual([{ sides: ['long', 'short'], entries: [stop(1)] }]);
  });

  it('gives each side its own row when they differ, and skips an empty one', () => {
    expect(
      protectionSummary(
        strategy({ long: { protective: [stop(1)] }, short: { protective: [stop(3)] } }),
      ),
    ).toEqual([
      { sides: ['long'], entries: [stop(1)] },
      { sides: ['short'], entries: [stop(3)] },
    ]);
    expect(protectionSummary(strategy({ short: { protective: [stop(3)] } }))).toEqual([
      { sides: ['short'], entries: [stop(3)] },
    ]);
    expect(protectionSummary(undefined)).toEqual([]);
  });
});

describe('sideProtections / hasAnyProtectionBlock', () => {
  it('reads the protections of one side, and tells whether any side has a block', () => {
    const s = strategy({ short: { protective: [] } });

    expect(sideProtections(s, 'long')).toEqual([]);
    expect(hasAnyProtectionBlock(s)).toBe(true);
    expect(hasAnyProtectionBlock(strategy({}))).toBe(false);
  });
});

describe('activeProtectionsLine', () => {
  const SL = { tpsl: 'sl', sizePercent: 100 } as ProtectiveOrderEntry;
  const TP = { tpsl: 'tp', sizePercent: 50 } as ProtectiveOrderEntry;

  it('counts the active protections of each side, by kind', () => {
    expect(
      activeProtectionsLine({ long: { protective: [SL] }, short: { protective: [TP, SL, SL] } }),
    ).toBe('Long 1 SL · Short 1 TP, 2 SL');
  });

  // Le bot ne pose pas une protection éteinte : la compter dirait une garde protégée qui ne l'est pas.
  it('leaves out a protection that is switched off', () => {
    expect(activeProtectionsLine({ long: { protective: [SL, { ...TP, enabled: false }] } })).toBe(
      'Long 1 SL',
    );
  });

  it('is null when nothing is active, or nothing is there', () => {
    expect(activeProtectionsLine({ long: { protective: [{ ...SL, enabled: false }] } })).toBeNull();
    expect(activeProtectionsLine({ short: { protective: [] } })).toBeNull();
    expect(activeProtectionsLine(undefined)).toBeNull();
  });
});

describe('activeLatentsLine', () => {
  const LATENT = { orderType: 'limit', sizePercent: 50 } as LatentOrderEntry;

  it('counts the active latent entries of each side', () => {
    expect(
      activeLatentsLine({ long: { latent: [LATENT, LATENT] }, short: { latent: [LATENT] } }),
    ).toBe('Long 2 · Short 1');
  });

  // Un latent éteint n'est pas posé : le compter dirait une entrée qui n'arrivera pas.
  it('leaves out a latent entry that is switched off', () => {
    expect(activeLatentsLine({ long: { latent: [LATENT, { ...LATENT, enabled: false }] } })).toBe(
      'Long 1',
    );
  });

  it('is null when nothing is active, or nothing is there', () => {
    expect(activeLatentsLine({ long: { latent: [{ ...LATENT, enabled: false }] } })).toBeNull();
    expect(activeLatentsLine({ short: { latent: [] } })).toBeNull();
    expect(activeLatentsLine(undefined)).toBeNull();
  });
});
