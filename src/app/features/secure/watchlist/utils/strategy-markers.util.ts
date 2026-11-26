import type { TimelineSignal } from '@syldel/trading-shared-types';
import type { SeriesMarker, Time } from 'lightweight-charts';
import type { HeldPosition } from './held-positions.util';

/** Une stratégie à l'écran, avec la couleur qui l'identifie sur le chart. */
export interface StrategySignalLayer {
  strategyId: string;
  name: string;
  color: string;
  /**
   * Ce que ses règles signalent. Plus dessiné depuis les types partagés 0.38.0 : seul le
   * signalement d'une bougie encore en cours s'en sert (`forming-candle.util.ts`).
   */
  signals: readonly TimelineSignal[];
  /** Ce que la simulation a tenu : c'est ce que les marqueurs et la bande dessinent. */
  positions: readonly HeldPosition[];
}

/**
 * ============================================================================
 * 📍 STRATEGY MARKERS
 * Fusionne les positions de plusieurs stratégies en un seul jeu de marqueurs : une
 * flèche à l'entrée, une à chaque sortie — par signal, stop, cible ou palier.
 *
 * Lus sur ce que la simulation a **tenu** (`held-positions.util.ts`), et non plus
 * sur la timeline des signaux : depuis que le bot rejoue la stratégie entière, une
 * sortie par stop n'a pas de signal, et un signal de sortie retenu par
 * `exitBehavior` n'est pas une sortie.
 *
 * `lightweight-charts` n'accepte qu'un jeu par série, et **exige qu'il soit
 * trié par temps croissant** — deux stratégies entrelacées produisent
 * mécaniquement des temps désordonnés, d'où le tri final. C'est la raison
 * d'être de cette fonction, et la raison pour laquelle elle est pure et testée
 * plutôt que fondue dans le service qui parle au chart.
 *
 * Un marqueur ne porte plus que **deux** informations, et le fait deux fois
 * plutôt qu'une :
 *
 * - **couleur** : la stratégie (la légende, ce sont les chips et le bandeau) ;
 * - **position et forme** : entrée sous la bougie avec une flèche haute, sortie
 *   au-dessus avec une flèche basse.
 *
 * Cette redondance est voulue. Le côté long/short a quitté les marqueurs pour
 * la bande de positions (`StrategyPositionsOverlayService`), qui le montre sur
 * toute la durée et non au seul instant du signal ; les deux canaux restants
 * peuvent donc se renforcer au lieu de coder deux choses différentes. Une
 * version précédente mettait le côté sur la forme, et une flèche haute au-dessus
 * d'une bougie — sortie de short — se lisait de travers.
 *
 * Aucun libellé, délibérément. Une première version écrivait « EMA/SMA cross
 * EXIT LONG » sur chaque marqueur : sur un écran de téléphone, deux stratégies
 * et une trentaine de signaux suffisaient à rendre le chart illisible.
 * ============================================================================
 */
export function buildStrategyMarkers(
  layers: readonly Pick<StrategySignalLayer, 'color' | 'positions'>[],
): SeriesMarker<Time>[] {
  const markers = layers.flatMap((layer) =>
    layer.positions.flatMap((position) => [
      {
        time: Math.floor(position.entryTime / 1000) as Time,
        position: 'belowBar' as const,
        color: layer.color,
        shape: 'arrowUp' as const,
      },
      ...position.exitTimes.map((time) => ({
        time: Math.floor(time / 1000) as Time,
        position: 'aboveBar' as const,
        color: layer.color,
        shape: 'arrowDown' as const,
      })),
    ]),
  );

  return markers.sort((a, b) => (a.time as number) - (b.time as number));
}
