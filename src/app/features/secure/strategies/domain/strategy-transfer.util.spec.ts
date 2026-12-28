import type { StrategyRules } from '@syldel/trading-shared-types';
import type { StrategyBlock, StrategyDocument } from '../models/strategy-document.model';
import { STRATEGY_DOCUMENT_SCHEMA_VERSION } from '../models/strategy-document.model';
import {
  STRATEGY_TRANSFER_FORMAT,
  documentsToWrite,
  exportStrategies,
  parseStrategyTransfer,
  planImport,
} from './strategy-transfer.util';

/**
 * Les trois règles que ce fichier garde :
 *
 * - **rien n'est écrasé**, parce qu'un import est un texte étranger et que la
 *   bibliothèque est la seule copie des stratégies de l'utilisateur ;
 * - **rien n'est abandonné en silence** : une entrée refusée est nommée, un
 *   `id` déjà pris donne une copie annoncée. Importer trois stratégies et n'en
 *   voir apparaître que deux sans un mot est la défaillance muette que ce dépôt
 *   met en premier ;
 * - **rien n'est écarté d'une stratégie sans être nommé** : un champ que l'import ne lit pas la
 *   fait refuser, avec sa place.
 */
const RULES = {
  long: {
    entry: { type: 'comparison', left: { type: 'price', field: 'close' }, operator: 'GT' },
  },
} as unknown as StrategyRules;

/** `RULES` tel qu'un document 1 le portait, une fois migré : allumé, sortie par défaut. */
const BLOCK: StrategyBlock = {
  exitBehavior: 'STRATEGY_SIGNAL',
  long: { signals: { enabled: true, ...RULES.long! } },
};

const DOCUMENT: StrategyDocument = {
  id: 'st_1',
  name: 'Breakout',
  block: BLOCK,
  createdAt: 1_000,
  updatedAt: 2_000,
  schemaVersion: STRATEGY_DOCUMENT_SCHEMA_VERSION,
};

/** Générateur déterministe : un test ne doit pas dépendre de `crypto`. */
function ids(): () => string {
  let n = 0;
  return () => `st_new_${++n}`;
}

/** Une copie de la marketplace : le compte a posé son origine à l'import (0.47.0). */
const ORIGIN = {
  publishedId: 'pub_5b0e7c1a-2f3d-4e8b-9a6c-1d2e3f4a5b6c',
  version: 2,
  name: 'Breakout',
  author: 'rabby_01',
};
const MARKETPLACE_COPY: StrategyDocument = { ...DOCUMENT, forkedFrom: ORIGIN };

describe('exportStrategies', () => {
  it('writes an envelope that says what it is and when', () => {
    // Un tableau nu ne dit ni qui l'a produit ni sous quelle forme, et savoir
    // quelle version a écrit un document est une exigence du dépôt.
    const parsed = JSON.parse(exportStrategies([DOCUMENT], 1_700));

    expect(parsed.format).toBe(STRATEGY_TRANSFER_FORMAT);
    expect(parsed.version).toBe(2);
    expect(parsed.exportedAt).toBe(1_700);
    expect(parsed.strategies).toEqual([DOCUMENT]);
  });

  it('indents, because a human or an AI reads this', () => {
    expect(exportStrategies([DOCUMENT], 1_700)).toContain('\n  ');
  });

  it('survives a round trip without losing a field', () => {
    const { documents, refused } = parseStrategyTransfer(
      exportStrategies([DOCUMENT], 1_700),
      ids(),
      9_999,
    );

    expect(refused).toEqual([]);
    expect(documents).toEqual([DOCUMENT]);
  });

  // « Copy as JSON » dit d'où vient une copie de la marketplace : pour information seulement, un
  // import ne la garde pas (voir `planImport`).
  it('exports the marketplace origin of a copy, for information', () => {
    const parsed = JSON.parse(exportStrategies([MARKETPLACE_COPY], 1_700));

    expect(parsed.strategies[0].forkedFrom).toEqual(ORIGIN);
  });
});

describe('parseStrategyTransfer', () => {
  it('reads the envelope, a bare array and a single document', () => {
    /**
     * Les deux tolérances sont des décisions : une IA à qui on demande « une
     * stratégie » rend un objet, et un tableau nu reste sans ambiguïté. Les
     * refuser ne protégerait de rien.
     */
    const envelope = exportStrategies([DOCUMENT], 1_700);
    const bare = JSON.stringify([DOCUMENT]);
    const alone = JSON.stringify(DOCUMENT);

    for (const text of [envelope, bare, alone]) {
      expect(parseStrategyTransfer(text, ids(), 9_999).documents).toEqual([DOCUMENT]);
    }
  });

  it('says the clipboard is not JSON rather than failing mute', () => {
    const result = parseStrategyTransfer('not json at all', ids(), 9_999);

    expect(result.documents).toEqual([]);
    expect(result.refused).toHaveLength(1);
    expect(result.refused[0]?.reasons[0]).toMatch(/^It cannot be read as JSON: .+/);
  });

  it('names the entry it refuses, and why', () => {
    // « some entries were invalid » laisserait chercher laquelle.
    const text = JSON.stringify([
      { name: 'No rules here' },
      { rules: RULES },
      'not an object',
      DOCUMENT,
    ]);

    const { documents, refused } = parseStrategyTransfer(text, ids(), 9_999);

    expect(documents).toEqual([DOCUMENT]);
    expect(refused).toEqual([
      {
        title: '“No rules here”',
        reasons: ['It has no "block" object: exitBehavior, long and short go inside it.'],
      },
      { title: 'Entry 2', reasons: ['It has no name.'] },
      { title: 'Entry 3', reasons: ['It is not a JSON object.'] },
    ]);
  });

  it('keeps the good entries when one is refused', () => {
    // Le contraire ferait perdre un lot entier pour une virgule.
    const text = JSON.stringify([DOCUMENT, { name: 'Broken' }]);

    const { documents, refused } = parseStrategyTransfer(text, ids(), 9_999);

    expect(documents).toHaveLength(1);
    expect(refused).toHaveLength(1);
  });

  it('fills what is missing with values that change no meaning', () => {
    // Un `id` absent fait un document neuf, des dates absentes valent
    // maintenant. Rien là-dedans ne touche au bloc.
    const [document] = parseStrategyTransfer(
      JSON.stringify({ name: 'From an AI', block: BLOCK }),
      ids(),
      9_999,
    ).documents;

    expect(document).toEqual({
      id: 'st_new_1',
      name: 'From an AI',
      block: BLOCK,
      createdAt: 9_999,
      updatedAt: 9_999,
      schemaVersion: STRATEGY_DOCUMENT_SCHEMA_VERSION,
    });
  });

  // Un export d'avant le 2026-11-26, ou ce qu'une IA écrit d'après un ancien exemple : des règles
  // seules. Migrées explicitement, jamais refusées — elles restent sans ambiguïté.
  it('reads a version 1 document as its block, its rules switched on', () => {
    const [document] = parseStrategyTransfer(
      JSON.stringify({ name: 'From an old export', rules: RULES, schemaVersion: 1 }),
      ids(),
      9_999,
    ).documents;

    expect(document?.block).toEqual(BLOCK);
    expect(document?.schemaVersion).toBe(2);
    expect('rules' in document!).toBe(false);
  });

  it('keeps an id it was given, rather than minting a new one', () => {
    // Même raison que la migration des anciens charts : garder l'`id` rend
    // l'import idempotent et laisse un sens aux références.
    const [document] = parseStrategyTransfer(JSON.stringify(DOCUMENT), ids(), 9_999).documents;

    expect(document.id).toBe('st_1');
  });

  it('keeps a schema version from a newer build instead of lowering it', () => {
    /**
     * Un document écrit par un build plus récent doit continuer à se déclarer
     * comme tel : `isFromNewerSchema` s'en sert pour avertir qu'il peut porter
     * des nœuds que ce build ne sait pas interpréter. Le rabaisser le ferait
     * passer pour compris.
     */
    const text = JSON.stringify({ ...DOCUMENT, schemaVersion: 99 });

    expect(parseStrategyTransfer(text, ids(), 9_999).documents[0]?.schemaVersion).toBe(99);
  });

  it('trims a name but refuses one made only of spaces', () => {
    const padded = parseStrategyTransfer(
      JSON.stringify({ name: '  Spaced  ', rules: RULES }),
      ids(),
      9_999,
    );
    const blank = parseStrategyTransfer(
      JSON.stringify({ name: '   ', rules: RULES }),
      ids(),
      9_999,
    );

    expect(padded.documents[0]?.name).toBe('Spaced');
    expect(blank.documents).toEqual([]);
  });

  it('refuses rules that are not an object, a list included', () => {
    // `rules` est un arbre nommé par côté, jamais une liste : accepter un
    // tableau ferait entrer un document que le bot refusera plus tard.
    const text = JSON.stringify({ name: 'Listy', rules: [] });

    expect(parseStrategyTransfer(text, ids(), 9_999).documents).toEqual([]);
  });
});

/**
 * Rien de ce qui est collé ne disparaît sans un mot (2026-12-28). Avant, un champ que l'import ne
 * connaissait pas était écarté en silence : des protections écrites **à côté** de `block` donnaient
 * une stratégie sans protection, importée comme si de rien n'était.
 */
describe('parseStrategyTransfer on what it would have lost', () => {
  const refusalOf = (entry: unknown): string[] => {
    const { documents, refused } = parseStrategyTransfer(JSON.stringify(entry), ids(), 9_999);
    expect(documents).toEqual([]);
    return refused.flatMap((one) => one.reasons);
  };

  it.each(['protective', 'long', 'short', 'exitBehavior', 'leverage'])(
    'refuses "%s" written beside the block, by name',
    (field) => {
      const reasons = refusalOf({ name: 'Beside', block: BLOCK, [field]: [] });

      expect(reasons).toHaveLength(1);
      expect(reasons[0]).toContain(`Unknown field "${field}"`);
    },
  );

  // Ces quatre-là appartiennent à la stratégie d'une paire. Dans un bloc, `name` et `shortname`
  // remplaceraient ceux du document, et `settings` n'est jamais contrôlé.
  it.each(['name', 'shortname', 'description', 'settings'])(
    'refuses "%s" inside the block, where it would be read as something else',
    (field) => {
      const reasons = refusalOf({ name: 'Inside', block: { ...BLOCK, [field]: 'x' } });

      expect(reasons).toEqual([
        `Unknown field "${field}" in its block, which holds exitBehavior, long and short.`,
      ]);
    },
  );

  it('refuses a block and its former shape together, since only one would be read', () => {
    expect(refusalOf({ name: 'Both', block: BLOCK, rules: RULES })[0]).toContain(
      'Unknown field "rules"',
    );
  });

  it('refuses a side it does not know in the former shape', () => {
    expect(refusalOf({ name: 'Sides', rules: { ...RULES, Short: {} } })).toEqual([
      'Unknown field "Short" in its rules, which hold long and short.',
    ]);
  });

  it('refuses a value of the wrong kind instead of replacing it', () => {
    // Un `id` ou une date illisibles étaient remplacés par une valeur neuve, sans le dire.
    const reasons = refusalOf({ ...DOCUMENT, id: 12, createdAt: 'yesterday', description: 3 });

    expect(reasons.join(' ')).toContain('The id must be');
    expect(reasons.join(' ')).toContain('createdAt must be');
    expect(reasons.join(' ')).toContain('The description must be');
  });

  it('refuses an origin it cannot read', () => {
    expect(refusalOf({ ...DOCUMENT, forkedFrom: 'pub_x' })).toHaveLength(1);
  });

  it('refuses the whole text when a key is written twice, and says where', () => {
    const text = JSON.stringify({ name: 'Twice', block: BLOCK }).replace(
      '"enabled":true',
      '"enabled":true,"enabled":false',
    );

    const { documents, refused } = parseStrategyTransfer(text, ids(), 9_999);

    expect(documents).toEqual([]);
    expect(refused[0]?.reasons).toEqual([
      '"block.long.signals.enabled" is written twice: only the last one would be read.',
    ]);
  });

  describe('in the envelope', () => {
    const envelope = { format: STRATEGY_TRANSFER_FORMAT, version: 2, strategies: [DOCUMENT] };

    it('refuses the export of another application', () => {
      expect(refusalOf({ ...envelope, format: 'other-app' })[0]).toContain('other-app');
    });

    it('refuses an export written by a newer version of this app', () => {
      expect(refusalOf({ ...envelope, version: 3 })[0]).toContain('newer version of this app');
    });

    it('refuses a version it cannot compare', () => {
      expect(refusalOf({ ...envelope, version: '3' })).toEqual(['"version" must be a number.']);
    });

    it('still reads the export of an older version', () => {
      const text = JSON.stringify({ ...envelope, version: 1 });

      expect(parseStrategyTransfer(text, ids(), 9_999).documents).toEqual([DOCUMENT]);
    });

    it('refuses what is written beside the list of strategies', () => {
      expect(refusalOf({ ...envelope, protective: [] })).toEqual([
        'Unknown field "protective" beside "strategies".',
      ]);
    });

    it('says when the list is empty, or is not a list', () => {
      expect(refusalOf({ ...envelope, strategies: [] })).toEqual(['It holds no strategy.']);
      expect(refusalOf({ ...envelope, strategies: DOCUMENT })).toEqual([
        '"strategies" must be a list.',
      ]);
    });
  });
});

describe('planImport', () => {
  it('lets a document whose id is free in, untouched', () => {
    const [decision] = planImport([DOCUMENT], [], ids(), 5_000);

    expect(decision).toEqual({
      document: DOCUMENT,
      outcome: 'added',
      originalName: 'Breakout',
      originDropped: false,
    });
  });

  it('does not duplicate a document that is already there', () => {
    // Réexporter puis recoller le même texte ne doit rien créer.
    const decisions = planImport([DOCUMENT], [DOCUMENT], ids(), 5_000);

    expect(decisions[0]?.outcome).toBe('already-present');
    expect(documentsToWrite(decisions)).toEqual([]);
  });

  it('ignores the dates when deciding whether it is the same strategy', () => {
    // Sans ça, une horloge qui a tourné suffirait à dupliquer.
    const sameButLater = { ...DOCUMENT, createdAt: 7_000, updatedAt: 8_000 };

    expect(planImport([sameButLater], [DOCUMENT], ids(), 5_000)[0]?.outcome).toBe(
      'already-present',
    );
  });

  it('copies under a new id rather than overwriting a different strategy', () => {
    /**
     * Le cas qui compte : deux stratégies différentes portant le même `id`.
     * Écraser perdrait le travail de l'utilisateur ; sauter en silence lui
     * ferait croire que l'import a tout pris.
     */
    const incoming = {
      ...DOCUMENT,
      name: 'Breakout v2',
      block: { exitBehavior: 'NEVER' as const },
    };

    const [decision] = planImport([incoming], [DOCUMENT], ids(), 5_000);

    expect(decision?.outcome).toBe('copied');
    expect(decision?.originalName).toBe('Breakout v2');
    expect(decision?.document.id).toBe('st_new_1');
    expect(decision?.document.name).toBe('Breakout v2 (imported)');
    expect(decision?.document.createdAt).toBe(5_000);
  });

  it('never returns the id of an existing document for a copy', () => {
    const incoming = { ...DOCUMENT, name: 'Other' };

    const [decision] = planImport([incoming], [DOCUMENT], ids(), 5_000);

    expect(decision?.document.id).not.toBe(DOCUMENT.id);
  });

  it('sees a clash between two entries of the same paste', () => {
    // Le deuxième entrant doit se heurter au premier, pas seulement à la
    // bibliothèque : une liste construite au fil de l'eau le permet.
    const twin = { ...DOCUMENT, name: 'Twin' };

    const decisions = planImport([DOCUMENT, twin], [], ids(), 5_000);

    expect(decisions.map((d) => d.outcome)).toEqual(['added', 'copied']);
    expect(decisions[1]?.document.id).not.toBe(decisions[0]?.document.id);
  });

  /**
   * L'origine d'une copie de la marketplace, que « Copy as JSON » exporte. Seul le compte la pose,
   * à l'import de la marketplace ; un document collé est un document neuf de l'utilisateur, que le
   * compte refuserait de créer avec (`400 FORKED_FROM_SET_BY_ACCOUNT`). Retirée, et dit.
   */
  describe('with the marketplace origin of a copy', () => {
    it('reads it from the paste, only to be able to say it is dropped', () => {
      const { documents } = parseStrategyTransfer(
        exportStrategies([MARKETPLACE_COPY], 1_700),
        ids(),
        9_999,
      );

      expect(documents[0]?.forkedFrom).toEqual(ORIGIN);
    });

    it('lets a pasted copy in without it, and marks it', () => {
      const [decision] = planImport([MARKETPLACE_COPY], [], ids(), 5_000);

      expect(decision).toEqual({
        document: DOCUMENT,
        outcome: 'added',
        originalName: 'Breakout',
        originDropped: true,
      });
    });

    it('copies a pasted copy under a new id without it, and marks it', () => {
      const incoming = { ...MARKETPLACE_COPY, block: { exitBehavior: 'NEVER' as const } };

      const [decision] = planImport([incoming], [DOCUMENT], ids(), 5_000);

      expect(decision?.outcome).toBe('copied');
      expect(decision?.document).not.toHaveProperty('forkedFrom');
      expect(decision?.originDropped).toBe(true);
    });

    // Recoller sur le même appareil l'export d'une copie qu'il range : rien n'est écrit, et la
    // copie rangée garde son origine — dire qu'elle est perdue serait faux.
    it('keeps the stored copy with its origin when the paste is already there', () => {
      const decisions = planImport([MARKETPLACE_COPY], [MARKETPLACE_COPY], ids(), 5_000);

      expect(decisions[0]).toMatchObject({
        outcome: 'already-present',
        document: MARKETPLACE_COPY,
        originDropped: false,
      });
      expect(documentsToWrite(decisions)).toEqual([]);
    });
  });
});
