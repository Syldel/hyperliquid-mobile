import { formatStrategyPath, type StrategyPathSegment } from './strategy-path.util';

/** Une chaîne JSON, ou l'un des signes qui structurent le texte. */
const TOKEN_RE = /"[^"\\]*(?:\\.[^"\\]*)*"|[{}[\],:]/g;

/** Un objet (`keys` non nul) ou une liste ouverte, et où on en est dedans. */
interface OpenLevel {
  keys: Set<string> | null;
  segment: StrategyPathSegment;
}

/**
 * Où une clé est écrite deux fois dans le même objet (`block.long.signals.entry.period`), ou `null`.
 *
 * `JSON.parse` accepte le doublon et garde la dernière valeur : `"period": 21, "period": 50` se
 * lit 50, et l'objet rendu ne garde aucune trace du 21. Seul le texte le montre encore.
 *
 * `text` doit déjà avoir passé `JSON.parse` : sa syntaxe n'est pas revérifiée ici.
 */
export function duplicateKeyPath(text: string): string | null {
  const levels: OpenLevel[] = [];
  let lastString = '';

  for (const [token] of text.matchAll(TOKEN_RE)) {
    const level = levels.at(-1);

    if (token === '{') levels.push({ keys: new Set(), segment: '' });
    else if (token === '[') levels.push({ keys: null, segment: 0 });
    else if (token === '}' || token === ']') levels.pop();
    else if (token === ',') {
      if (typeof level?.segment === 'number') level.segment += 1;
    } else if (token === ':') {
      if (!level?.keys) continue;
      // Décodée : `"a"` et `"\u0061"` sont la même clé.
      const key = JSON.parse(lastString) as string;
      const repeated = level.keys.has(key);
      level.keys.add(key);
      level.segment = key;
      if (repeated) return formatStrategyPath(levels.map((open) => open.segment));
    } else {
      lastString = token;
    }
  }

  return null;
}
