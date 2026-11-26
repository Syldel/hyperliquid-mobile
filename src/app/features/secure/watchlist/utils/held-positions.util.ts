import type { BacktestReport, PositionSide } from '@syldel/trading-shared-types';

/**
 * ============================================================================
 * 📌 HELD POSITIONS
 * Ce que la simulation du bloc a **tenu**, réduit à ce que le chart dessine :
 * quand une position s'ouvre, quand chacune de ses sorties tombe, quand elle est
 * refermée.
 *
 * Les marqueurs et la bande de positions se lisaient sur la timeline des
 * signaux, jusqu'à ce que le bot rejoue la stratégie entière (types partagés
 * 0.38.0, étape 3 de `docs/strategies/strategy-model.md`). Depuis, la timeline
 * ne dit plus que ce que les règles **signalent** : une sortie par stop n'y
 * figure pas, une entrée par un latent non plus, et une sortie retenue par
 * `exitBehavior` y figure alors que la position court encore. Les dessiner
 * d'après elle montrerait une stratégie que le bot ne joue pas.
 *
 * Tout vient du rapport, et de ses trois listes, disjointes par construction :
 * les trades ouverts **dans** la fenêtre et refermés, ceux ouverts dans la
 * fenêtre et encore ouverts, et ceux ouverts **avant** elle (`carriedIn`).
 *
 * ⚠️ Une position refermée entièrement dans l'amorçage n'est dans aucune des
 * trois : le rapport ne la porte pas, et elle n'est donc plus dessinée dans les
 * bougies d'amorçage, où la timeline la montrait. Une position héritée ne porte
 * que sa sortie finale (`BacktestCarriedPosition.exitTime`) : ses sorties
 * partielles éventuelles n'y sont pas.
 * ============================================================================
 */

export interface HeldPosition {
  side: PositionSide;
  entryTime: number;
  /**
   * Les bougies de ses sorties, dans l'ordre, sans doublon : deux paliers pris dans la même bougie
   * font une seule flèche, un marqueur ne disant que l'instant.
   */
  exitTimes: number[];
  /** La bougie de sa dernière sortie, `null` pour une position encore ouverte à la fin. */
  closedAt: number | null;
}

export function heldPositionsOf(
  report: Pick<BacktestReport, 'trades' | 'openPositions' | 'carriedIn'>,
): HeldPosition[] {
  const distinctTimes = (legs: readonly { time: number }[]) => [
    ...new Set(legs.map((leg) => leg.time)),
  ];

  const positions: HeldPosition[] = [
    ...report.trades.map((trade) => ({
      side: trade.side,
      entryTime: trade.entryTime,
      exitTimes: distinctTimes(trade.exits),
      closedAt: trade.exitTime,
    })),
    ...report.openPositions.map((position) => ({
      side: position.side,
      entryTime: position.entryTime,
      exitTimes: distinctTimes(position.exits),
      closedAt: null,
    })),
    ...report.carriedIn.map((position) => ({
      side: position.side,
      entryTime: position.entryTime,
      exitTimes: position.exitTime === null ? [] : [position.exitTime],
      closedAt: position.exitTime,
    })),
  ];

  return positions.sort((a, b) => a.entryTime - b.entryTime);
}
