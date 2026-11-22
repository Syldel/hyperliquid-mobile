import type { IndicatorMetadata } from '@syldel/trading-shared-types';

/**
 * Filtre la liste du sélecteur d'indicateurs sur ce que l'utilisateur tape.
 *
 * On cherche dans le libellé **et** dans le nom technique : les abréviations
 * qu'on tape d'instinct (`hma`, `bb`, `sd`) n'apparaissent pas dans les libellés
 * (« Hull Moving Average », « Bollinger Bands », « Standard Deviation »).
 *
 * Chaque mot de la requête doit apparaître, dans n'importe quel ordre : « rsi
 * stoch » trouve « Stochastic RSI ». Casse et accents sont ignorés — le
 * catalogue vient du bot (`/exchanges/meta`), rien ne garantit qu'il restera
 * en ASCII.
 *
 * L'ordre du catalogue est conservé : c'est celui du bot, et un tri par
 * pertinence déplacerait les lignes sous le doigt à chaque frappe.
 */
export function filterIndicators(
  indicators: readonly IndicatorMetadata[],
  query: string,
): IndicatorMetadata[] {
  const tokens = fold(query).split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return [...indicators];

  return indicators.filter((meta) => {
    const haystack = fold(`${meta.label} ${meta.name}`);
    return tokens.every((token) => haystack.includes(token));
  });
}

function fold(text: string): string {
  return text
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase()
    .trim();
}
