import { MAX_PRICE_DECIMALS } from '@syldel/hl-shared-types';
import { roundPrice, roundSize } from '@utils/hl-rounding.utils';
import { limitSpread, marketTriggerBound, type TriggerKind } from '@utils/limit-spread.util';
import { MIN_ORDER_VALUE_USD } from '@utils/order-minimum.utils';

/** Ce qui, dans un ordre déclencheur, détermine le prix limite proposé. */
/** Les types d'ordre du formulaire. `market` : un IOC au prix plafond, voir `market-order/`. */
export type OrderKind = 'limit' | 'trigger' | 'market';

export interface TriggerOrderState {
  triggerPx: string;
  isMarket: boolean;
  tpsl: TriggerKind;
}

/** L'ordre EXISTANT à l'ouverture : son état, et le prix limite qu'il porte réellement. */
export interface OriginalTriggerOrder extends TriggerOrderState {
  limitPx: string;
}

export interface LimitFromTriggerInput extends TriggerOrderState {
  /**
   * L'ordre existant tel qu'à l'ouverture, ou `null` en création. En modification, un état
   * **identique** n'est pas une saisie de l'utilisateur : c'est l'ordre tel qu'il est, et
   * son limite est celui qu'il porte.
   */
  original: OriginalTriggerOrder | null;
  orderKind: OrderKind;
  isBuy: boolean;
  szDecimals: number;
  isSpot: boolean;
}

/**
 * Le prix limite à proposer pour un ordre déclencheur : le déclencheur écarté de
 * `limitSpread(tpsl)` pour un déclencheur limite, ou la borne de l'exchange (`marketTriggerBound`)
 * pour un déclencheur au marché ; arrondi comme l'exchange l'exige.
 *
 * - `null` : **rien à proposer** (ce n'est pas un ordre déclencheur).
 * - `''` : un déclencheur absent ou illisible — le limite proposé est vide, pas celui d'un
 *   déclencheur précédent.
 *
 * En modification, tant que l'ordre est tel qu'à l'ouverture, le limite proposé est **celui
 * de l'ordre** : sans ce garde, ouvrir un ordre existant remplaçait son vrai prix limite
 * (80000 devenait 81081, mesuré le 2026-10-16) ; et sans le retour à la valeur d'origine,
 * remettre le déclencheur à sa valeur laissait le limite dérivé de la saisie intermédiaire
 * (mesuré le même jour). Dès que le déclencheur, le type ou le TP/SL change, le limite suit
 * de nouveau — un premier garde coupait aussi ce suivi, qui existait avant.
 */
export function limitFromTrigger(input: LimitFromTriggerInput): string | null {
  if (input.orderKind !== 'trigger') return null;
  const o = input.original;
  if (
    o &&
    o.triggerPx === input.triggerPx &&
    o.isMarket === input.isMarket &&
    o.tpsl === input.tpsl
  ) {
    return o.limitPx;
  }

  const trigger = parseFloat(input.triggerPx);
  if (!trigger || trigger < 0) return '';

  // Au marché, l'exchange recalcule sa propre borne et ignore ce limite : on affiche la sienne
  // (voir `limit-spread.util.ts`). Un déclencheur LIMITE garde un écart choisi, qui est réel.
  if (input.isMarket) {
    return marketTriggerBound({
      triggerPx: input.triggerPx,
      isBuy: input.isBuy,
      szDecimals: input.szDecimals,
      isSpot: input.isSpot,
    });
  }

  const spread = limitSpread(input.tpsl);
  const factor = input.isBuy ? 1 + spread : 1 - spread;
  return roundPrice(trigger * factor, input.szDecimals, input.isSpot);
}

/** Un prix saisi est exploitable : un nombre strictement positif. */
export function isPositivePrice(text: string): boolean {
  const n = parseFloat(text);
  return Number.isFinite(n) && n > 0;
}

/**
 * Les prix dont l'ordre a besoin sont là. Sans ce contrôle, le bouton restait actif sur un champ vide
 * et l'ordre partait avec `limitPx: "NaN"` (mesuré le 2026-10-16), c'est le serveur qui le refusait. Un
 * ordre déclencheur a besoin des DEUX : le déclencheur, et le limite qui en est dérivé ou saisi.
 */
export function orderPricesReady(input: {
  orderKind: OrderKind;
  limitPx: string;
  triggerPx: string;
}): boolean {
  // Un ordre au marché n'a pas de prix saisi : son plafond se calcule à la confirmation, sur le mid
  // relu à ce moment-là (`market-order/market-execution.util.ts`).
  if (input.orderKind === 'market') return true;
  if (!isPositivePrice(input.limitPx)) return false;
  return input.orderKind !== 'trigger' || isPositivePrice(input.triggerPx);
}

/**
 * Un prix saisi que la grille du marché ne sait pas écrire, dit avant l'envoi, ou `null`. Il partait à 0
 * jusqu'au 2026-12-23, et c'est le gateway qui le refusait. Un ordre au marché n'a pas de prix saisi.
 */
export function unwritablePriceRefusal(input: {
  orderKind: OrderKind;
  limitPx: string;
  triggerPx: string;
  szDecimals: number;
  isSpot: boolean;
}): string | null {
  const { orderKind, limitPx, triggerPx, szDecimals, isSpot } = input;
  if (orderKind === 'market') return null;

  const typed: Array<[string, string]> = [['limit', limitPx]];
  if (orderKind === 'trigger') typed.unshift(['trigger', triggerPx]);
  const refused = typed.find(([, price]) => roundPrice(price, szDecimals, isSpot) === '');
  if (!refused) return null;

  const decimals = Math.max(MAX_PRICE_DECIMALS[isSpot ? 'spot' : 'perp'] - szDecimals, 0);
  return `The ${refused[0]} price "${refused[1]}" cannot be sent: this market takes a plain number above zero, with at most ${decimals} decimals.`;
}

/**
 * L'ordre est sous le minimum de 10 $, et Hyperliquid le refusera.
 *
 * Exception : un ordre reduce-only, limite ou au marché, qui ferme EXACTEMENT toute la position.
 * Hyperliquid l'accepte sous 10 $, mesuré le 2026-11-12 deux fois depuis le mobile :
 * - un IOC de 0,00001 BTC (0,71 $), rempli (603233856328) ;
 * - un ordre limite ALO de 0,00013 BTC (9,28 $), resté `open` au carnet 5,6 s, puis rempli en
 *   maker (603249193381).
 * Une fermeture PARTIELLE sous 10 $ est refusée (2,2 $ et 9,29 $, voir `partialCloseRefusal`).
 *
 * Un déclencheur (TP/SL) n'en profite pas, et c'est mesuré : le 2026-11-13, un Stop Market
 * reduce-only de 0,005 ETH (9,86 $ à son déclencheur) a été ACCEPTÉ à la pose, puis `triggered` et
 * `minTradeNtlRejected` à la même milliseconde, sans exécution (603956585419). Le laisser passer
 * poserait un stop qui disparaît au moment où il devait protéger.
 *
 * `position` : la position lue sur la paire, ou `null`. Si elle a changé depuis, l'ordre n'est plus
 * une fermeture totale et le serveur le refuse : un refus visible, pas un ordre faux.
 */
export function isBelowOrderMinimum(input: {
  usd: number | null;
  orderKind: OrderKind;
  reduceOnly: boolean;
  isBuy: boolean;
  sz: number;
  position: { isBuy: boolean; sz: number } | null;
}): boolean {
  const { usd, orderKind, reduceOnly, isBuy, sz, position } = input;
  if (usd === null || usd >= MIN_ORDER_VALUE_USD) return false;
  const closesWholePosition =
    orderKind !== 'trigger' &&
    reduceOnly &&
    position !== null &&
    position.isBuy !== isBuy &&
    Math.abs(sz - position.sz) <= 1e-12;
  return !closesWholePosition;
}

/**
 * La taille qui part réellement : la saisie arrondie à la précision de la paire, comme
 * `buildOrderDetails` l'envoie. `NaN` si la saisie n'est pas un nombre.
 *
 * C'est elle que le minimum de 10 $ doit juger, pas la saisie : « 0.005045 » ETH (4 décimales)
 * part en 0,0050, soit 9,91 $ à 1 982, alors que la saisie affichait 10,00 $ (relevé le 2026-11-13).
 */
export function sentSize(sz: string, szDecimals: number): number {
  const typed = parseFloat(sz);
  return Number.isNaN(typed) ? NaN : parseFloat(roundSize(typed, szDecimals));
}

/**
 * Ce qu'un champ de prix montre quand on le quitte : le prix qui partira. Pas de message d'arrondi à côté : il
 * alourdissait la saisie sans rien changer à la décision (choix de l'utilisateur, 2026-12-23).
 *
 * Un prix qui part tel quel garde son écriture : `limitFromTrigger` reconnaît un ordre existant au texte de son
 * déclencheur, et réécrire « 80000.0 » en « 80000 » lui ferait remplacer le vrai limite de l'ordre. Un prix que le
 * marché ne sait pas écrire reste aussi : l'envoi le refuse en le nommant (`unwritablePriceRefusal`).
 */
export function settledPrice(typed: string, szDecimals: number, isSpot: boolean): string {
  const sent = roundPrice(typed, szDecimals, isSpot);
  return sent === '' || Number(sent) === Number(typed) ? typed : sent;
}

/** La même chose pour la taille (`sentSize`). Une saisie sous le plus petit pas se lit donc 0. */
export function settledSize(typed: string, szDecimals: number): string {
  const sent = sentSize(typed, szDecimals);
  return Number.isNaN(sent) || sent === Number(typed) ? typed : roundSize(sent, szDecimals);
}

/**
 * La taille par défaut : la plus petite qui atteint `MIN_ORDER_VALUE_USD` au prix donné, à la
 * précision de la paire, donc arrondie AU-DESSUS. L'ancienne, `(10 / prix).toFixed(6)`, partait
 * arrondie au plus proche et pouvait tomber sous 10 $.
 */
export function minimumOrderSize(price: number, szDecimals: number): string {
  const factor = 10 ** szDecimals;
  // La marge absorbe l'erreur des flottants : 10 / 2000 × 10⁴ ne doit pas monter de 50 à 51.
  const units = Math.ceil((MIN_ORDER_VALUE_USD / price) * factor - 1e-9);
  return (units / factor).toFixed(szDecimals);
}

/**
 * Le prix auquel la valeur d'un ordre se compare à `MIN_ORDER_VALUE_USD`.
 *
 * Un déclencheur AU MARCHÉ se juge à son déclencheur, pas à son prix limite : ce limite n'est que
 * la borne de glissement de 10 % que l'exchange applique de toute façon. Le juger à la borne
 * bloquait un stop — mesuré le 2026-11-12 : 0,00015 BTC, déclencheur 71 800, borne 64 621,
 * « 9,69 $ » et bouton désactivé ; un stop de même taille, posé après une exécution au marché
 * (déclencheur 71 510, borne 64 360, 9,65 $), a été ACCEPTÉ à la pose (oid 602706369092).
 *
 * Et son EXÉCUTION, mesurée le 2026-11-12 au soir : un Stop Market de 0,00014 BTC, 9,01 $ à sa
 * borne (64 349) et 10,01 $ à son déclencheur (71 498), s'est déclenché et a été REMPLI à 71 493
 * (603229340180). Hyperliquid ne juge donc pas le minimum à la borne au déclenchement, ce que
 * cette règle suppose. Et l'inverse, mesuré le 2026-11-13 : 9,86 $ à son déclencheur, refusé au
 * déclenchement (`isBelowOrderMinimum`). Le minimum se juge donc bien au déclencheur, ce que fait
 * cette règle. ⚠️ Un stop exécuté sous 10 $ après un gap n'est pas mesuré (roadmap, point 9).
 *
 * Un déclencheur LIMITE aussi, mesuré le 2026-11-13 : un Stop Limit de 0,0052 ETH, 10,18 $ à son
 * déclencheur (1 958) et 9,67 $ à son prix limite (1 860,1), s'est déclenché et a été REMPLI à
 * 1 957 (604013908327). Le juger à son prix limite, comme avant, bloquait à tort. ⚠️ Rempli au
 * déclenchement, en taker ; un stop limite resté au carnet à son prix limite après un gap n'est pas
 * mesuré.
 *
 * Un ordre au marché se juge au marché ; un ordre limite au prix limite saisi, sinon au marché.
 */
export function notionalPrice(input: {
  orderKind: OrderKind;
  limitPx: string;
  triggerPx: string;
  currentPrice: number | null;
}): number | null {
  const current = input.currentPrice && input.currentPrice > 0 ? input.currentPrice : null;
  if (input.orderKind === 'market') return current;
  if (input.orderKind === 'trigger') {
    return isPositivePrice(input.triggerPx) ? parseFloat(input.triggerPx) : current;
  }
  return isPositivePrice(input.limitPx) ? parseFloat(input.limitPx) : current;
}

/**
 * Le prix limite d'un ordre déclencheur est du MAUVAIS côté du déclencheur : sous lui pour un
 * achat, au-dessus pour une vente. Le limite est le pire prix accepté, donc il se trouve
 * toujours du côté où l'on accepte de payer plus (achat) ou de recevoir moins (vente) que le
 * déclencheur. Un limite inversé est un ordre qui se déclenche sans pouvoir s'exécuter, et rien
 * ne le dit : c'est ce que permet un limite saisi à la main, qui survit à un changement de sens
 * (mesuré le 2026-10-16). Égal au déclencheur est permis — c'est un choix, pas une erreur.
 * `false` quand un des deux prix manque : `orderPricesReady` s'en charge.
 */
export function isLimitOnWrongSide(input: {
  isBuy: boolean;
  limitPx: string;
  triggerPx: string;
}): boolean {
  if (!isPositivePrice(input.limitPx) || !isPositivePrice(input.triggerPx)) return false;
  const limit = parseFloat(input.limitPx);
  const trigger = parseFloat(input.triggerPx);
  return input.isBuy ? limit < trigger : limit > trigger;
}

/**
 * Sous cet écart, le limite d'un Stop Loss LIMITE est jugé trop serré : 1 %. Un CHOIX, large
 * à dessein — la mesure ne donne pas de seuil, seulement un cas.
 *
 * La mesure (ETH, 2026-10-18) : un Stop Limit au limite **égal** au déclencheur (2377.0 pour
 * 2377.0) s'est déclenché, puis son ordre limite de vente est **resté au carnet 826 secondes**,
 * au-dessus du meilleur acheteur, avant d'être exécuté en maker quand le prix est remonté. Pendant
 * ces 13 minutes 46 secondes la position est restée ouverte, **sans protection** : c'est le cas
 * que la doc officielle décrit. L'écart entre le mark, qui déclenche, et le carnet, qui exécute,
 * est petit sur ETH (au déclenchement d'un stop à 2378.0, le meilleur acheteur était à 2377.5,
 * 0,02 % plus bas) et plus grand sur un marché HIP-3 mince (`io:ANTH` : mark 0,45 sous le milieu
 * du carnet, oracle 2,3 plus bas). Le défaut du formulaire, 5 %, est loin de ce seuil.
 */
export const STOP_LIMIT_TIGHT_BELOW = 0.01;

/**
 * L'écart entre le limite et le déclencheur, en fraction du déclencheur, du côté où le limite est
 * PIRE que lui : sous le déclencheur pour une vente, au-dessus pour un achat. Négatif quand le
 * limite est du mauvais côté (`isLimitOnWrongSide` le bloque alors). `null` quand un des deux prix
 * n'est pas exploitable.
 */
export function stopLimitSpread(input: {
  isBuy: boolean;
  limitPx: string;
  triggerPx: string;
}): number | null {
  if (!isPositivePrice(input.limitPx) || !isPositivePrice(input.triggerPx)) return null;
  const limit = parseFloat(input.limitPx);
  const trigger = parseFloat(input.triggerPx);
  return input.isBuy ? (limit - trigger) / trigger : (trigger - limit) / trigger;
}

/**
 * Un Stop Loss LIMITE dont le limite est si proche du déclencheur qu'il peut se déclencher sans
 * s'exécuter (voir `STOP_LIMIT_TIGHT_BELOW`). Un Take Profit limite serré n'en est pas un : il
 * garde le prix visé, et le laisser en attente ne laisse pas une position sans protection. Un
 * déclencheur au marché non plus : l'exchange applique sa propre borne de 10 % et ignore `p`.
 */
export function isStopLimitTight(input: {
  orderKind: OrderKind;
  tpsl: TriggerKind;
  isMarket: boolean;
  isBuy: boolean;
  limitPx: string;
  triggerPx: string;
}): boolean {
  if (input.orderKind !== 'trigger' || input.isMarket || input.tpsl !== 'sl') return false;
  const spread = stopLimitSpread(input);
  return spread !== null && spread < STOP_LIMIT_TIGHT_BELOW;
}
