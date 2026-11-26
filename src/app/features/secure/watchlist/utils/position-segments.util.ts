import type { HeldPosition } from './held-positions.util';

/** Une période pendant laquelle une position est ouverte. `to === null` = encore ouverte à la fin. */
export interface PositionSegment {
  side: 'LONG' | 'SHORT';
  from: number;
  to: number | null;
}

/**
 * ============================================================================
 * 📊 POSITION SEGMENTS
 * Les périodes pendant lesquelles la simulation tient une position.
 *
 * Les marqueurs du chart montrent des **instants** ; cette fonction produit ce
 * qu'ils ne peuvent pas montrer : des **durées**. « Je suis long ici, à plat
 * là, short ensuite » est la question qu'on se pose vraiment en jugeant une
 * stratégie, et aucune flèche ne peut y répondre seule.
 *
 * Lues sur ce que la simulation a tenu (`held-positions.util.ts`) depuis les
 * types partagés 0.38.0, et non plus reconstituées depuis les signaux : chaque
 * côté y était suivi indépendamment, si bien qu'un long et un short pouvaient
 * se chevaucher — ce que le bot, qui tient une position par paire, ne fait
 * jamais. La simulation non plus, désormais.
 * ============================================================================
 */
export function buildPositionSegments(positions: readonly HeldPosition[]): PositionSegment[] {
  return positions
    .map((position) => ({
      side: position.side,
      from: position.entryTime,
      to: position.closedAt,
    }))
    .sort((a, b) => a.from - b.from);
}

/** Un point de la bande de positions, au format attendu par un histogramme. */
export interface PositionBar {
  /** En SECONDES, comme tout ce que reçoit lightweight-charts. */
  time: number;
  value: number;
  color: string;
}

/** Hauteur d'une barre dans sa ligne : laisse un filet vide entre deux stratégies. */
const BAR_HEIGHT = 0.8;

/**
 * Étale les segments sur les bougies, pour que la bande soit continue plutôt
 * qu'un point à chaque évènement.
 *
 * `row` est l'indice de la stratégie : la barre occupe `[row, row + 0.8]`, ce
 * qui empile les stratégies en lignes distinctes sur une même échelle.
 *
 * La bougie de sortie est exclue (`time < to`) : à cet instant la position est
 * refermée, la colorer laisserait croire qu'elle court encore.
 *
 * **Une bougie où long et short sont ouverts ensemble prend la couleur
 * `overlap`.** Ça ne devrait plus arriver : la simulation du bloc tient une
 * position à la fois, et le rapport refuse une position qui en chevaucherait une
 * autre (`OVERLAPPING_POSITION`) au lieu de la porter. La règle reste, parce
 * qu'un chevauchement qui apparaîtrait malgré tout doit se voir plutôt que
 * d'être peint de la couleur du premier segment trouvé. Même règle d'ouverture
 * que le rapport — la bougie de sortie ne compte pas —, si bien qu'un
 * retournement sur une même bougie n'est pas un chevauchement.
 */
export function buildPositionBars(
  segments: readonly PositionSegment[],
  candleTimesMs: readonly number[],
  row: number,
  colors: { long: string; short: string; overlap: string },
): PositionBar[] {
  const bars: PositionBar[] = [];

  for (const time of [...candleTimesMs].sort((a, b) => a - b)) {
    const openSides = new Set(
      segments
        .filter(
          (candidate) => candidate.from <= time && (candidate.to === null || time < candidate.to),
        )
        .map((segment) => segment.side),
    );
    if (openSides.size === 0) continue;

    bars.push({
      time: Math.floor(time / 1000),
      value: row + BAR_HEIGHT,
      color:
        openSides.size > 1 ? colors.overlap : openSides.has('SHORT') ? colors.short : colors.long,
    });
  }

  return bars;
}
