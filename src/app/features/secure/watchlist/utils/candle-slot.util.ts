/**
 * Où un instant tombe dans les bougies chargées, pour y accrocher le début ou la fin d'un trait.
 *
 * Le chart arrondissait l'instant à la bougie la **plus proche** (`Math.round`). Un ordre posé dans la
 * seconde moitié de la bougie en cours tombait donc sur la suivante, qui n'existe pas encore :
 * `timeToCoordinate` rendait `null`, et le trait partait du **bord gauche**, comme un ordre présent depuis
 * le début de la fenêtre. Vu le 2026-11-22 sur `xyz:ANT` : un TP et un SL posés à 15:18 et 15:19 UTC,
 * dernière bougie chargée de 15:15, dessinés depuis la veille — jusqu'à la bougie suivante. La même
 * règle faisait viser une bougie future à la fin d'un ordre terminé dans les dernières minutes, dont le
 * segment n'était alors pas dessiné du tout.
 *
 * La règle : la bougie qui **contient** l'instant, c'est-à-dire la dernière ouverte à cet instant ou
 * avant.
 *
 * - `before` : antérieur à la première bougie — le trait part du bord gauche, à raison ;
 * - `after` : postérieur à la fin de la dernière — plus récent que la série chargée (les bougies restent
 *   en cache un quart de leur intervalle) : le bord **droit**, jamais le gauche ;
 * - `candle` : la bougie qui le contient. Dans un trou de la série (un marché HIP-3 sans échange pendant
 *   une bougie n'a pas de bougie), c'est la dernière bougie avant le trou : un peu tôt, mais sur le chart.
 */
export type CandleSlot = { kind: 'before' } | { kind: 'after' } | { kind: 'candle'; t: number };

/** `times` : les ouvertures des bougies chargées, en ms, croissantes. */
export function candleSlot(times: readonly number[], intervalMs: number, time: number): CandleSlot {
  let lo = 0;
  let hi = times.length - 1;
  let found = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (times[mid] <= time) {
      found = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  if (found === -1) return { kind: 'before' };
  if (found === times.length - 1 && time >= times[found] + intervalMs) return { kind: 'after' };
  return { kind: 'candle', t: times[found] };
}
