import type {
  IExchangeStrategy,
  PairDocument,
  PairProvenance,
  StrategySide,
} from '@syldel/trading-shared-types';
import type { LibraryEntry, WalletLibrary } from '../../strategies/domain/library-state.util';
import { canonicalJson } from '../../strategies/domain/library-sync.util';
import {
  toStrategyDocument,
  type StrategyBlock,
  type StrategyDocument,
} from '../../strategies/models/strategy-document.model';
import { envelopeOf, pairStrategyOf } from './pair-strategy.util';
import { withProtectiveDefaults } from './protective-entry-form.util';
import { SIDE_KEYS, SIDE_LABELS } from './strategy-sides.util';

/**
 * ============================================================================
 * 🔗 D'OÙ VIENT LA STRATÉGIE D'UNE PAIRE (étape 5c2)
 *
 * Une paire garde toujours sa **copie** de stratégie ; la provenance dit de
 * quel document de la bibliothèque, à quelle version **du compte**, elle a été
 * tirée (`PairProvenance`, trading-shared-types 0.43.0). Rien ne suit le
 * document en silence : la bibliothèque accepte les brouillons, et une paire
 * pilote de l'argent réel. Une version plus récente se signale, et s'applique
 * par un geste, avec le verdict du bot.
 *
 * ⚠️ Pas d'empreinte (décidé le 2026-12-01) : quand la bibliothèque est passée
 * à une version plus récente, l'app ne sait plus si la copie de la paire avait
 * été éditée depuis celle qu'elle nomme — il faudrait le contenu de l'ancienne
 * version, que le compte ne garde pas. L'écran dit alors « vN available », sans
 * prétendre que la paire est intacte.
 * ============================================================================
 */

/**
 * La provenance que ce document peut donner à une paire, ou `null`.
 *
 * Il faut qu'il soit rangé sur le compte (`base` ≥ 1) **et** que rien n'attende ici
 * (`pending: 'none'`) : un document modifié sur cet appareil n'est plus la version `base` du
 * compte. Le lier sous ce numéro ferait dire à la paire qu'elle tient la version 3 d'un document
 * dont le compte n'a jamais rangé ce contenu.
 */
export function linkableProvenance(entry: LibraryEntry | undefined): PairProvenance | null {
  if (!entry || entry.base < 1 || entry.pending !== 'none') return null;
  return { strategyId: entry.document.id, version: entry.base, name: entry.document.name };
}

/** Ce que l'écran peut dire de la provenance d'une paire. */
export type PairProvenanceStatus =
  /** La paire ne vient pas de la bibliothèque, ou n'y est plus liée. */
  | { kind: 'none' }
  | {
      /**
       * - `current` : la bibliothèque est à la version nommée, et la copie de la paire en est le
       *   contenu ;
       * - `edited` : la bibliothèque est à la version nommée, la copie a changé depuis ;
       * - `unsynced` : cet appareil a des changements du document qui n'ont pas rejoint le compte,
       *   ou connaît une version plus ancienne que celle de la paire — rien ne se compare ;
       * - `gone` : le document a quitté la bibliothèque ;
       * - `unverified` : absent ici, sans qu'un passage de synchronisation fait **après** la lecture
       *   des paires l'ait confirmé — un autre appareil a pu le créer et le lier entre-temps.
       */
      kind: 'current' | 'edited' | 'unsynced' | 'gone' | 'unverified';
      provenance: PairProvenance;
      /**
       * Le nom de la version que la paire nomme, gardé par la provenance — jamais le nom courant
       * du document : un renommage fait une nouvelle version, et « From “long only” v1 » attribuerait
       * à la v1 un nom qu'elle n'a jamais porté (vu dans le navigateur le 2026-12-01).
       */
      name: string;
    }
  | {
      /** La bibliothèque est à une version plus récente que celle de la paire. */
      kind: 'newer';
      provenance: PairProvenance;
      name: string;
      /** La version du compte que cet appareil tient, et son contenu (son nom compris). */
      version: number;
      document: StrategyDocument;
    };

/**
 * Où en est la paire par rapport à la bibliothèque.
 *
 * `libraryVerified` : un passage de synchronisation a abouti **après** la lecture des paires. Sans
 * lui, un document absent ici n'est pas déclaré disparu — c'est un diagnostic qu'on lirait comme
 * une perte.
 */
export function pairProvenanceStatus(
  pair: Pick<PairDocument, 'strategy' | 'provenance'>,
  library: WalletLibrary | null,
  libraryVerified: boolean,
): PairProvenanceStatus {
  const provenance = pair.provenance;
  if (!provenance) return { kind: 'none' };

  const name = provenance.name;
  const entry = library?.entries.find((e) => e.document.id === provenance.strategyId);
  // Supprimé ici, même si le compte ne l'a pas encore pris : pour celui qui regarde, il est parti.
  if (entry?.pending === 'delete') return { kind: 'gone', provenance, name };
  if (!entry) return { kind: libraryVerified ? 'gone' : 'unverified', provenance, name };

  if (entry.pending !== 'none' || entry.base < provenance.version) {
    return { kind: 'unsynced', provenance, name };
  }
  if (entry.base > provenance.version) {
    return { kind: 'newer', provenance, name, version: entry.base, document: entry.document };
  }
  const same =
    pair.strategy !== undefined &&
    canonicalJson(comparable(appliedStrategy(pair.strategy, blockOf(pair.strategy)))) ===
      canonicalJson(comparable(appliedStrategy(pair.strategy, entry.document.block)));
  return { kind: same ? 'current' : 'edited', provenance, name };
}

/**
 * La stratégie de la paire si on lui appliquait ce bloc : son **enveloppe** (le choix du
 * catalogue, ses réglages), et le bloc entier — comme `pickRules` dans la modale, qui fait venir
 * latents et protections avec les règles.
 *
 * `usesRules` vaut `true` : une paire n'a de provenance que sur une stratégie à règles, la modale
 * la retirant quand une stratégie codée est choisie.
 *
 * Les deux côtés d'une comparaison passent par ici, et non la stratégie relue du compte contre la
 * stratégie recomposée : une stratégie écrite par un build plus ancien (un `settings: {}` que
 * `pairStrategyOf` n'écrit plus) se lirait sinon comme éditée.
 */
export function appliedStrategy(
  current: IExchangeStrategy,
  block: StrategyBlock,
): IExchangeStrategy {
  return pairStrategyOf(envelopeOf(current), block, true);
}

/**
 * La stratégie, les défauts de ses protections en toutes lettres. Toucher une protection dans
 * l'éditeur les écrit sur toutes celles du côté : sans ce passage, une paire revenue à l'identique
 * se lisait « edited since » (vu le 2026-12-30 sur ETH).
 */
function comparable(strategy: IExchangeStrategy): IExchangeStrategy {
  const read = { ...strategy };
  for (const key of SIDE_KEYS) {
    const side = strategy[key];
    if (!side?.protective) continue;
    read[key] = { ...side, protective: side.protective.map(withProtectiveDefaults) };
  }
  return read;
}

/** Le bloc d'une stratégie de paire, comme le builder le rouvre. */
export function blockOf(strategy: IExchangeStrategy): StrategyBlock {
  return toStrategyDocument(strategy, 'pair-copy').block;
}

/**
 * Ce qu'appliquer une autre version changerait, une phrase par élément qui change : le
 * comportement de sortie, puis côté par côté les règles, leur interrupteur, les latents et les
 * protections. Vide si rien ne change — l'appelant le dit alors autrement.
 *
 * Écrit pour être lu **avant** de toucher une paire peut-être activée : nommer « les protections
 * changent » sans dire de quel côté ferait accepter à l'aveugle.
 */
export function describeStrategyChange(
  current: IExchangeStrategy | undefined,
  next: IExchangeStrategy,
  exitLabel: (value: string) => string,
): string[] {
  const lines: string[] = [];
  if (current?.exitBehavior !== next.exitBehavior) {
    const was = current?.exitBehavior ? exitLabel(current.exitBehavior) : 'none';
    lines.push(`Exit: ${was} → ${exitLabel(next.exitBehavior)}.`);
  }
  const before = current && comparable(current);
  const after = comparable(next);
  for (const side of SIDE_KEYS) {
    const changes = sideChanges(before?.[side], after[side]);
    if (changes.length > 0) lines.push(`${SIDE_LABELS[side]}: ${changes.join(', ')}.`);
  }
  return lines;
}

function sideChanges(before: StrategySide | undefined, after: StrategySide | undefined): string[] {
  const changes: string[] = [];
  const was = before?.signals;
  const will = after?.signals;

  for (const branch of ['entry', 'exit'] as const) {
    const had = was?.[branch];
    const has = will?.[branch];
    if (canonicalJson(had ?? null) === canonicalJson(has ?? null)) continue;
    changes.push(
      has === undefined
        ? `${branch} rules removed`
        : had === undefined
          ? `${branch} rules added`
          : `${branch} rules change`,
    );
  }
  // Seulement si les deux portent des règles : sinon « ajoutées » ou « retirées » l'a déjà dit.
  if (was && will && (was.enabled === true) !== (will.enabled === true)) {
    changes.push(will.enabled === true ? 'rules turn on' : 'rules turn off');
  }

  changes.push(...listChange('latent entries', before?.latent, after?.latent));
  changes.push(...listChange('protections', before?.protective, after?.protective));
  return changes;
}

function listChange(label: string, before: unknown[] | undefined, after: unknown[] | undefined) {
  const from = before?.length ?? 0;
  const to = after?.length ?? 0;
  if (from !== to) return [`${label} ${from} → ${to}`];
  if (canonicalJson(before ?? []) !== canonicalJson(after ?? [])) return [`${label} change`];
  return [];
}

/** La ligne de la carte : d'où vient la stratégie, et ce qu'on en sait. */
export function provenanceLine(status: PairProvenanceStatus): string | null {
  if (status.kind === 'none') return null;
  const from = `From “${status.name}” v${status.provenance.version}`;
  switch (status.kind) {
    case 'current':
      return from;
    case 'edited':
      return `${from} · edited since`;
    case 'newer':
      return `${from} · v${status.version} available`;
    case 'gone':
      return `${from} · no longer in your library`;
    case 'unsynced':
      return `${from} · library not synced`;
    case 'unverified':
      return `${from} · not in this device's library yet`;
  }
}
