import type {
  IExchangeStrategy,
  LogicalGroup,
  PairProvenance,
  ProtectiveOrderEntry,
} from '@syldel/trading-shared-types';
import {
  emptyWalletLibrary,
  type LibraryEntry,
  type WalletLibrary,
} from '../../strategies/domain/library-state.util';
import type { StrategyDocument } from '../../strategies/models/strategy-document.model';
import {
  appliedStrategy,
  blockOf,
  describeStrategyChange,
  linkableProvenance,
  pairProvenanceStatus,
  provenanceLine,
  type PairProvenanceStatus,
} from './pair-provenance.util';
import { toProtectiveEntries, toProtectiveEntryForm } from './protective-entry-form.util';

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

const BELOW_90: LogicalGroup = {
  type: 'logical',
  operator: 'AND',
  conditions: [
    {
      type: 'comparison',
      left: { type: 'price', field: 'close' },
      operator: 'LT',
      right: { type: 'number', value: 90 },
    },
  ],
};

const STOP: ProtectiveOrderEntry = {
  tpsl: 'sl',
  anchor: { source: 'ENTRY' },
  distance: { unit: 'ATR', value: 1.5 },
  sizePercent: 100,
};

/** `STOP` après un passage dans l'éditeur : les mêmes réglages, ses défauts en toutes lettres. */
const [STOP_RESAVED] = toProtectiveEntries([toProtectiveEntryForm(STOP)]);

/** Le document de la bibliothèque, à la version 3 du compte. */
const DOCUMENT: StrategyDocument = {
  id: 'st_3f6c2a9e',
  name: 'Basic HMA 9X21',
  block: {
    exitBehavior: 'STRATEGY_SIGNAL',
    long: { signals: { enabled: true, entry: ABOVE_100, exit: BELOW_90 }, protective: [STOP] },
  },
  createdAt: 1,
  updatedAt: 2,
  schemaVersion: 2,
};

const PROVENANCE: PairProvenance = { strategyId: DOCUMENT.id, version: 3, name: DOCUMENT.name };

/** La stratégie qu'une paire tient quand on lui a appliqué `DOCUMENT`, telle que la modale l'écrit. */
const APPLIED: IExchangeStrategy = {
  name: 'Advanced Logical Rules',
  shortname: 'advanced-rules',
  exitBehavior: 'STRATEGY_SIGNAL',
  long: { signals: { enabled: true, entry: ABOVE_100, exit: BELOW_90 }, protective: [STOP] },
};

const entry = (overrides: Partial<LibraryEntry> = {}): LibraryEntry => ({
  document: DOCUMENT,
  base: 3,
  pending: 'none',
  ...overrides,
});

const libraryWith = (...entries: LibraryEntry[]): WalletLibrary => ({
  ...emptyWalletLibrary(),
  account: { serviceUrl: 'http://localhost:3010', joinedAt: 1, lastSyncedAt: 2 },
  entries,
});

describe('linkableProvenance', () => {
  it('names the document, the version the account holds, and its name', () => {
    expect(linkableProvenance(entry())).toEqual(PROVENANCE);
  });

  // Un document jamais rangé n'a pas de version du compte à nommer.
  it('gives none for a document never stored on the account', () => {
    expect(linkableProvenance(entry({ base: 0, pending: 'write' }))).toBeNull();
  });

  // Le contenu d'ici n'est plus la version 3 du compte : le lier sous ce numéro mentirait.
  it('gives none for a document whose changes here have not reached the account', () => {
    expect(linkableProvenance(entry({ pending: 'write' }))).toBeNull();
  });

  it('gives none for a document deleted here', () => {
    expect(linkableProvenance(entry({ pending: 'delete' }))).toBeNull();
  });

  it('gives none for a document that is not there', () => {
    expect(linkableProvenance(undefined)).toBeNull();
  });
});

describe('pairProvenanceStatus', () => {
  const linked = (strategy: IExchangeStrategy = APPLIED) => ({ strategy, provenance: PROVENANCE });

  it('says nothing of a pair without provenance', () => {
    expect(pairProvenanceStatus({ strategy: APPLIED }, libraryWith(entry()), true)).toEqual({
      kind: 'none',
    });
  });

  it('reads a pair that holds the version it names as current', () => {
    expect(pairProvenanceStatus(linked(), libraryWith(entry()), true).kind).toBe('current');
  });

  // Relue du compte, la stratégie n'a pas l'ordre de clés de l'app, et un build plus ancien
  // écrivait `settings: {}`. Ni l'un ni l'autre n'est une édition.
  it('reads key order and an empty settings object from an older build as unchanged', () => {
    const reordered = JSON.parse(
      JSON.stringify({
        settings: {},
        long: { protective: [STOP], signals: { exit: BELOW_90, entry: ABOVE_100, enabled: true } },
        exitBehavior: 'STRATEGY_SIGNAL',
        shortname: 'advanced-rules',
        name: 'Advanced Logical Rules',
      }),
    ) as IExchangeStrategy;

    expect(pairProvenanceStatus(linked(reordered), libraryWith(entry()), true).kind).toBe(
      'current',
    );
  });

  // Vu le 2026-12-30 : une distance changée puis remise laissait « edited since » sur la carte.
  it('reads a protection the editor wrote back unchanged as unchanged, in either direction', () => {
    expect(STOP_RESAVED).not.toEqual(STOP);
    const resaved = { ...APPLIED, long: { ...APPLIED.long, protective: [STOP_RESAVED] } };
    expect(pairProvenanceStatus(linked(resaved), libraryWith(entry()), true).kind).toBe('current');

    const document: StrategyDocument = {
      ...DOCUMENT,
      block: { ...DOCUMENT.block, long: resaved.long },
    };
    expect(pairProvenanceStatus(linked(), libraryWith(entry({ document })), true).kind).toBe(
      'current',
    );
  });

  // Ces deux réglages changent où le bot pose l'ordre : les confondre avec leur défaut tairait une
  // vraie édition.
  it.each<[string, Partial<ProtectiveOrderEntry>]>([
    ['the follow mode', { followMode: 'TIGHTEN_ONLY' }],
    ['the entry bound', { boundedByEntry: true }],
  ])('still reads a pair as edited when %s leaves its default', (_, change) => {
    const moved = { ...APPLIED, long: { ...APPLIED.long, protective: [{ ...STOP, ...change }] } };
    expect(pairProvenanceStatus(linked(moved), libraryWith(entry()), true).kind).toBe('edited');
  });

  it('reads a pair whose copy changed since the version it names as edited', () => {
    const tighter = { ...APPLIED, long: { ...APPLIED.long, protective: [] } };
    expect(pairProvenanceStatus(linked(tighter), libraryWith(entry()), true).kind).toBe('edited');
  });

  it('names a newer version of the account, with its content and its name', () => {
    const v5 = { ...DOCUMENT, name: 'Basic HMA 9X21, wider stop' };
    expect(
      pairProvenanceStatus(linked(), libraryWith(entry({ document: v5, base: 5 })), true),
    ).toEqual({
      kind: 'newer',
      provenance: PROVENANCE,
      name: 'Basic HMA 9X21',
      version: 5,
      document: v5,
    });
  });

  // Rien ne se compare à la version 3 : le contenu d'ici n'est plus celui du compte.
  it('compares nothing while the document has changes here not on the account', () => {
    expect(
      pairProvenanceStatus(linked(), libraryWith(entry({ pending: 'write' })), true).kind,
    ).toBe('unsynced');
  });

  // Un autre appareil a appliqué une version que celui-ci n'a pas encore reçue.
  it('compares nothing while this device knows an older version than the pair', () => {
    expect(pairProvenanceStatus(linked(), libraryWith(entry({ base: 2 })), true).kind).toBe(
      'unsynced',
    );
  });

  it('says a document absent after a sync has left the library, under the name the pair kept', () => {
    expect(pairProvenanceStatus(linked(), libraryWith(), true)).toEqual({
      kind: 'gone',
      provenance: PROVENANCE,
      name: 'Basic HMA 9X21',
    });
  });

  // Un autre appareil a pu créer le document et y lier la paire après le dernier passage d'ici :
  // l'annoncer disparu serait un diagnostic faux.
  it('does not declare a document gone before a sync has confirmed it', () => {
    expect(pairProvenanceStatus(linked(), libraryWith(), false).kind).toBe('unverified');
    expect(pairProvenanceStatus(linked(), null, false).kind).toBe('unverified');
  });

  it('says a document deleted here is gone, before the account has taken the deletion', () => {
    expect(
      pairProvenanceStatus(linked(), libraryWith(entry({ pending: 'delete' })), false).kind,
    ).toBe('gone');
  });

  // Un renommage fait une nouvelle version : à version égale, le nom est celui que la paire garde.
  // « From “HMA cross” v3 » attribuerait à la v3 un nom qu'elle n'a pas porté.
  it('names the version the pair holds by the name it kept, not the current one', () => {
    const renamed = { ...DOCUMENT, name: 'HMA cross' };
    expect(
      pairProvenanceStatus(linked(), libraryWith(entry({ document: renamed, base: 4 })), true),
    ).toMatchObject({ kind: 'newer', name: 'Basic HMA 9X21' });
  });
});

describe('appliedStrategy', () => {
  // L'enveloppe — le choix du catalogue, ses réglages — reste celle de la paire ; le bloc vient
  // entier du document, latents et protections compris, comme dans la modale.
  it('keeps the envelope of the pair and takes the whole block of the document', () => {
    const current: IExchangeStrategy = {
      ...APPLIED,
      settings: { leverage: 3 },
      long: { signals: { enabled: true, entry: BELOW_90 }, latent: [] },
      short: { protective: [STOP] },
    };

    expect(appliedStrategy(current, DOCUMENT.block)).toEqual({
      name: 'Advanced Logical Rules',
      shortname: 'advanced-rules',
      exitBehavior: 'STRATEGY_SIGNAL',
      settings: { leverage: 3 },
      long: DOCUMENT.block.long,
    });
  });

  it('gives back the strategy of a pair applied to its own block', () => {
    expect(appliedStrategy(APPLIED, blockOf(APPLIED))).toEqual(APPLIED);
  });
});

describe('describeStrategyChange', () => {
  const label = (value: string) =>
    ({ STRATEGY_SIGNAL: 'Pure Strategy Signal', NEVER: 'No Algo Exit' })[value] ?? value;

  it('says nothing when nothing changes', () => {
    expect(describeStrategyChange(APPLIED, APPLIED, label)).toEqual([]);
  });

  // Annoncer « protections change » avant d'appliquer ferait chercher un changement qui n'existe pas.
  it('says nothing of protections that only differ by a default written out', () => {
    const resaved = { ...APPLIED, long: { ...APPLIED.long, protective: [STOP_RESAVED] } };

    expect(describeStrategyChange(resaved, APPLIED, label)).toEqual([]);
    expect(describeStrategyChange(APPLIED, resaved, label)).toEqual([]);
  });

  it('names the exit behavior by its label', () => {
    expect(describeStrategyChange(APPLIED, { ...APPLIED, exitBehavior: 'NEVER' }, label)).toEqual([
      'Exit: Pure Strategy Signal → No Algo Exit.',
    ]);
  });

  it('says side by side what changes in the rules, their switch, the latents and protections', () => {
    const next: IExchangeStrategy = {
      ...APPLIED,
      long: { signals: { enabled: false, entry: BELOW_90 }, protective: [STOP, STOP] },
      short: { signals: { enabled: true, entry: ABOVE_100 }, protective: [STOP] },
    };

    expect(describeStrategyChange(APPLIED, next, label)).toEqual([
      'Long: entry rules change, exit rules removed, rules turn off, protections 1 → 2.',
      'Short: entry rules added, protections 0 → 1.',
    ]);
  });

  it('says the protections change when their count stays the same', () => {
    const wider: ProtectiveOrderEntry = { ...STOP, distance: { unit: 'ATR', value: 3 } };
    const next = { ...APPLIED, long: { ...APPLIED.long, protective: [wider] } };

    expect(describeStrategyChange(APPLIED, next, label)).toEqual(['Long: protections change.']);
  });
});

describe('provenanceLine', () => {
  const status = (kind: Exclude<PairProvenanceStatus['kind'], 'none' | 'newer'>) =>
    ({ kind, provenance: PROVENANCE, name: 'Basic HMA 9X21' }) as PairProvenanceStatus;

  it('says where the strategy comes from, and what is known of it', () => {
    expect(provenanceLine(status('current'))).toBe('From “Basic HMA 9X21” v3');
    expect(provenanceLine(status('edited'))).toBe('From “Basic HMA 9X21” v3 · edited since');
    expect(provenanceLine(status('gone'))).toBe(
      'From “Basic HMA 9X21” v3 · no longer in your library',
    );
    expect(provenanceLine(status('unsynced'))).toBe(
      'From “Basic HMA 9X21” v3 · library not synced',
    );
    expect(
      provenanceLine({
        kind: 'newer',
        provenance: PROVENANCE,
        name: 'Basic HMA 9X21',
        version: 5,
        document: DOCUMENT,
      }),
    ).toBe('From “Basic HMA 9X21” v3 · v5 available');
  });

  it('gives no line to a pair without provenance', () => {
    expect(provenanceLine({ kind: 'none' })).toBeNull();
  });
});
