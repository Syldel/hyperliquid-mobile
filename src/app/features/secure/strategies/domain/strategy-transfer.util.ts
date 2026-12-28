import { checkStrategyLibraryDocument } from '@syldel/trading-shared-types';
import {
  migrateStrategyDocument,
  STRATEGY_DOCUMENT_SCHEMA_VERSION,
  withoutOrigin,
  type StrategyDocument,
} from '../models/strategy-document.model';
import { duplicateKeyPath } from './duplicate-key.util';

/**
 * ============================================================================
 * 📤 STRATEGY TRANSFER
 * Sortir une stratégie du téléphone et en faire rentrer une, par le
 * presse-papier.
 *
 * La bibliothèque vit en stockage local et ne survit pas à une réinstallation
 * (voir `docs/roadmap.md`). Mais la sauvegarde n'est pas le vrai gain : le
 * chemin visé est **une IA qui écrit du JSON, qu'on colle ici, qu'on backteste
 * dans `watchlist-detail`, puis qu'on confie au bot**. C'est aujourd'hui le
 * trajet le plus court entre une idée de stratégie et son évaluation.
 *
 * D'où le presse-papier plutôt qu'un fichier : il marche à l'identique en web
 * et dans une WebView, sans greffon Capacitor (`@capacitor/filesystem` et
 * `@capacitor/share` sont absents). Coller ce qu'une IA vient de produire est aussi
 * plus direct que l'enregistrer puis le repêcher dans un sélecteur.
 *
 * **Une seule forme en écriture, trois en lecture** :
 *
 * - on **écrit** toujours l'enveloppe complète, qui porte son format et sa
 *   version : un tableau nu ne dit pas qui l'a produit ni sous quelle forme,
 *   et « savoir quelle version a écrit ce document » est une exigence du dépôt ;
 * - on **lit** l'enveloppe, un tableau nu, ou un document seul — parce qu'une
 *   IA à qui on demande « une stratégie » rend naturellement un objet, et que
 *   refuser cette forme-là ne protégerait de rien : elle est sans ambiguïté.
 *
 * **Mais rien n'est écarté sans un mot** (2026-12-28). L'import est le seul
 * endroit où un texte étranger devient une stratégie : après lui, tout travaille
 * sur la forme interne. Un champ qu'il ne lit pas la fait donc refuser, avec sa
 * place. Avant, il le laissait tomber : des protections écrites à côté de
 * `block` donnaient une stratégie sans protection, annoncée « 1 imported ».
 *
 * Ce fichier lit l'**enveloppe et le document** ; ce que vaut le bloc se juge
 * dans `strategy-import-check.util.ts`.
 * ============================================================================
 */

export const STRATEGY_TRANSFER_FORMAT = 'hyperliquid-mobile/strategy-library';
/**
 * 2 depuis le 2026-11-26 : l'enveloppe porte des documents 2 (`block`). Une enveloppe 1, ou un
 * document 1 seul (`rules`), se lit toujours : chaque document passe par `migrateStrategyDocument`.
 */
export const STRATEGY_TRANSFER_VERSION = 2;

/** L'enveloppe écrite à l'export. */
export interface StrategyTransfer {
  format: typeof STRATEGY_TRANSFER_FORMAT;
  version: number;
  exportedAt: number;
  strategies: StrategyDocument[];
}

/**
 * Une entrée refusée, nommée. Jamais agrégé en « some entries were invalid » : un import qui laisse
 * tomber une stratégie sans dire laquelle est la défaillance muette que ce dépôt met en premier.
 */
export interface RefusedEntry {
  title: string;
  reasons: string[];
}

export interface TransferParseResult {
  /** Les documents exploitables, dans l'ordre du texte collé. */
  documents: StrategyDocument[];
  refused: RefusedEntry[];
}

/** Ce qu'il est advenu d'un document entrant. */
export type ImportOutcome =
  /** Son `id` était libre : il entre tel quel. */
  | 'added'
  /** Même `id`, même contenu : il est déjà là, rien n'est dupliqué. */
  | 'already-present'
  /** Même `id`, contenu différent : il entre sous un nouvel `id`, sans rien écraser. */
  | 'copied';

export interface ImportDecision {
  document: StrategyDocument;
  outcome: ImportOutcome;
  /** Le nom tel qu'il était avant un éventuel suffixe, pour pouvoir le dire. */
  originalName: string;
  /**
   * Le texte collé portait l'origine d'une copie de la marketplace (`forkedFrom`, que « Copy as
   * JSON » exporte), et le document écrit part sans elle. Jamais vrai pour « déjà là » : rien
   * n'est écrit, le document rangé garde la sienne.
   */
  originDropped: boolean;
}

/**
 * Le texte à mettre dans le presse-papier.
 *
 * Indenté : ce JSON est fait pour être lu et recollé par un humain ou une IA,
 * pas transporté sur un réseau.
 */
export function exportStrategies(
  documents: readonly StrategyDocument[],
  now: number = Date.now(),
): string {
  const transfer: StrategyTransfer = {
    format: STRATEGY_TRANSFER_FORMAT,
    version: STRATEGY_TRANSFER_VERSION,
    exportedAt: now,
    strategies: [...documents],
  };

  return JSON.stringify(transfer, null, 2);
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

const ENVELOPE_FIELDS: Readonly<Record<keyof StrategyTransfer, true>> = {
  format: true,
  version: true,
  exportedAt: true,
  strategies: true,
};

/**
 * Les champs d'une stratégie de paire qui n'ont pas leur place dans un bloc, et que la validation
 * partagée laisserait passer : `toExchangeStrategy` étale le bloc **par-dessus** `name` et
 * `shortname`, et `settings` n'est jamais contrôlé. Les autres intrus, elle les nomme elle-même.
 */
const NOT_IN_A_BLOCK = ['name', 'shortname', 'description', 'settings'];

/** Les trois formes acceptées, ramenées à une liste d'entrées brutes, ou la raison d'un refus. */
function entriesOf(parsed: unknown): unknown[] | string {
  const record = asRecord(parsed);
  const entries = record && 'strategies' in record ? envelopeEntries(record) : parsed;

  if (typeof entries === 'string') return entries;
  if (Array.isArray(entries)) return entries.length > 0 ? entries : 'It holds no strategy.';

  // Un document seul : accepté parce qu'il est sans ambiguïté, et parce que
  // c'est ce qu'une IA rend quand on lui demande « une stratégie ».
  return record ? [record] : 'It holds no strategy.';
}

function envelopeEntries(envelope: Record<string, unknown>): unknown[] | string {
  const { format, version, strategies } = envelope;

  if (format !== undefined && format !== STRATEGY_TRANSFER_FORMAT) {
    return `It was not exported by this app: its format is ${JSON.stringify(format)}.`;
  }
  if (version !== undefined && typeof version !== 'number') return '"version" must be a number.';
  if (version !== undefined && version > STRATEGY_TRANSFER_VERSION) {
    return `It was exported by a newer version of this app (format version ${version}, this one reads up to ${STRATEGY_TRANSFER_VERSION}). Update the app first.`;
  }
  const unknown = Object.keys(envelope).find((field) => !Object.hasOwn(ENVELOPE_FIELDS, field));
  if (unknown !== undefined) return `Unknown field "${unknown}" beside "strategies".`;

  return Array.isArray(strategies) ? strategies : '"strategies" must be a list.';
}

/** Ce qu'une entrée porte et que sa lecture perdrait, avant qu'elle ne soit lue. */
function lostByReading(entry: Record<string, unknown>): string[] {
  return [
    ...Object.keys(asRecord(entry['block']) ?? {})
      .filter((field) => NOT_IN_A_BLOCK.includes(field))
      .map(
        (field) =>
          `Unknown field "${field}" in its block, which holds exitBehavior, long and short.`,
      ),
    ...Object.keys(asRecord(entry['rules']) ?? {})
      .filter((field) => field !== 'long' && field !== 'short')
      .map((field) => `Unknown field "${field}" in its rules, which hold long and short.`),
  ];
}

/**
 * Lit un texte collé.
 *
 * `name` est **exigé**, avec `block` (document 2) ou `rules` (document 1, migré
 * explicitement par `migrateStrategyDocument`) : sans l'un ni l'autre il n'y a
 * pas de stratégie, et une stratégie sans nom est introuvable dans une liste.
 * Ce qui est **absent** est complété, par des valeurs qui ne changent le sens de
 * rien — un `id` absent en fait un document neuf, des dates absentes valent
 * maintenant. Ce qui est **présent et illisible** est refusé, par le contrôle
 * même du compte (`checkStrategyLibraryDocument`) : une stratégie qu'il
 * refuserait de ranger ne se synchroniserait pas.
 *
 * Le contenu du bloc n'est pas jugé ici (voir l'en-tête).
 */
export function parseStrategyTransfer(
  text: string,
  newId: () => string,
  now: number = Date.now(),
): TransferParseResult {
  const refuseAll = (reason: string): TransferParseResult => ({
    documents: [],
    refused: [{ title: 'The pasted text', reasons: [reason] }],
  });

  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (error) {
    // Le message du moteur dit où : « Expected ',' or '}' … at position 412 (line 18 column 5) ».
    return refuseAll(
      `It cannot be read as JSON: ${error instanceof Error ? error.message : error}`,
    );
  }

  const twice = duplicateKeyPath(text);
  if (twice !== null) {
    return refuseAll(`"${twice}" is written twice: only the last one would be read.`);
  }

  const entries = entriesOf(parsed);
  if (typeof entries === 'string') return refuseAll(entries);

  const documents: StrategyDocument[] = [];
  const refused: RefusedEntry[] = [];

  entries.forEach((entry, index) => {
    const record = asRecord(entry);
    const name = typeof record?.['name'] === 'string' ? record['name'].trim() : '';
    const refuse = (...reasons: string[]) =>
      refused.push({ title: name ? `“${name}”` : `Entry ${index + 1}`, reasons });

    if (!record) return refuse('It is not a JSON object.');
    if (!name) return refuse('It has no name.');

    const migrated = migrateStrategyDocument(record);
    if (!migrated) {
      return refuse('It has no "block" object: exitBehavior, long and short go inside it.');
    }

    const document: StrategyDocument = {
      ...migrated,
      id: migrated.id ?? newId(),
      name,
      createdAt: migrated.createdAt ?? now,
      updatedAt: migrated.updatedAt ?? now,
      schemaVersion: migrated.schemaVersion ?? STRATEGY_DOCUMENT_SCHEMA_VERSION,
    };
    const reasons = [
      ...lostByReading(record),
      ...checkStrategyLibraryDocument(document).map((issue) => issue.message),
    ];
    return reasons.length > 0 ? refuse(...reasons) : documents.push(document);
  });

  return { documents, refused };
}

/**
 * Ce que deviendrait chaque document entrant, sans rien écrire.
 *
 * ⚠️ **Jamais d'écrasement, et jamais d'abandon silencieux.** `importMissing`
 * saute un `id` déjà connu sans un mot : c'est juste pour une reprise de
 * données, où l'on ne veut pas remplacer ce que l'utilisateur a édité. Sur un
 * texte **étranger**, coller trois stratégies et n'en voir apparaître que deux
 * sans explication serait exactement le défaut que ce dépôt refuse. Un `id`
 * déjà pris donne donc soit « déjà là » quand le contenu est le même, soit une
 * copie sous un nouvel `id` — et l'appelant le dit.
 */
export function planImport(
  incoming: readonly StrategyDocument[],
  existing: readonly StrategyDocument[],
  newId: () => string,
  now: number = Date.now(),
): ImportDecision[] {
  const byId = new Map(existing.map((document) => [document.id, document]));
  const decisions: ImportDecision[] = [];

  for (const pasted of incoming) {
    // Un document collé est un document neuf de l'utilisateur, jamais la copie d'une version
    // publiée : seul le compte pose une origine, à l'import de la marketplace.
    const document = withoutOrigin(pasted);
    const originDropped = document !== pasted;
    const clash = byId.get(document.id);

    if (!clash) {
      decisions.push({ document, outcome: 'added', originalName: document.name, originDropped });
      byId.set(document.id, document);
      continue;
    }

    // Comparé sur ce qui fait la stratégie, et non sur les dates : réexporter
    // puis recoller le même document ne doit pas le dupliquer parce qu'une
    // horloge a tourné.
    const identical =
      clash.name === document.name &&
      JSON.stringify(clash.block) === JSON.stringify(document.block);

    if (identical) {
      decisions.push({
        document: clash,
        outcome: 'already-present',
        originalName: document.name,
        originDropped: false,
      });
      continue;
    }

    const copy: StrategyDocument = {
      ...document,
      id: newId(),
      name: `${document.name} (imported)`,
      createdAt: now,
      updatedAt: now,
    };
    decisions.push({
      document: copy,
      outcome: 'copied',
      originalName: document.name,
      originDropped,
    });
    byId.set(copy.id, copy);
  }

  return decisions;
}

/** Les documents qu'il faut réellement écrire — « déjà là » n'en est pas un. */
export function documentsToWrite(decisions: readonly ImportDecision[]): StrategyDocument[] {
  return decisions
    .filter((decision) => decision.outcome !== 'already-present')
    .map((decision) => decision.document);
}
