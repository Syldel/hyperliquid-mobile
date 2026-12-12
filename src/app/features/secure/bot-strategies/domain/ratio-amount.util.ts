import type { AvailableCapital } from '@utils/available-capital.utils';
import { MIN_ORDER_VALUE_USD } from '@utils/order-minimum.utils';

/**
 * Ce que vaut le ratio d'une paire : la valeur de la position que le bot ouvrirait maintenant.
 *
 * Elle se prend sur le capital **total**, engagé compris, et non sur le disponible : c'est la base
 * du gateway quand il convertit le pourcentage en taille (`resolveQuoteFromPercent`,
 * `nest-hyperliquid-gateway`, lu le 2026-12-12). L'app prenait le disponible, donc annonçait moins
 * que l'ordre réel dès qu'une position ou un ordre engageait du capital.
 *
 * C'est une valeur de position, pas une marge : le levier ne la change pas.
 *
 * `null` sans capital lu ou sans ratio : un montant inventé vaudrait moins que son absence.
 */
export function ratioAmount(capital: AvailableCapital | null, ratio: number): number | null {
  if (capital?.status !== 'ok' || !ratio) return null;
  return (capital.total * ratio) / 100;
}

/**
 * Au-dessus du minimum, la marge où l'arrondi de la taille peut encore faire refuser l'entrée : le
 * gateway tronque la taille au pas du marché avant de comparer. Un dollar, la marge que le bot
 * s'impose déjà (`BOT_MIN_ORDER_USD`, 11 $).
 */
const ROUNDING_MARGIN_USD = 1;

/**
 * Ce qu'il faut dire d'un montant trop petit pour qu'une entrée passe, ou `null`.
 *
 * Le refus arrive dans le gateway (`ORDER_MIN_VALUE`, 10 $ **compris**), donc dans les seuls
 * journaux du bot : relevé le 2026-12-12, une paire activée à 2,14 $ ne pouvait rien ouvrir, et
 * l'écran n'en disait rien. C'est un avertissement, jamais un blocage : le capital peut changer
 * avant la prochaine entrée.
 */
export function entryMinimumWarning(amount: number | null): string | null {
  if (amount === null) return null;
  if (amount <= MIN_ORDER_VALUE_USD) {
    return `An order must be worth more than $${MIN_ORDER_VALUE_USD}: with this ratio, every entry of the bot would be refused.`;
  }
  if (amount < MIN_ORDER_VALUE_USD + ROUNDING_MARGIN_USD) {
    return `Close to the $${MIN_ORDER_VALUE_USD} minimum: once its size is rounded down, an entry of the bot can be refused.`;
  }
  return null;
}
