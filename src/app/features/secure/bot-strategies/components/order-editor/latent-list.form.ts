import {
  AbstractControl,
  FormArray,
  FormGroup,
  ValidationErrors,
  ValidatorFn,
} from '@angular/forms';
import type { LatentOrderEntry } from '@syldel/trading-shared-types';
import {
  toLatentEntry,
  toLatentEntryForm,
  type CarriedLatentFields,
} from '../../domain/latent-entry-form.util';
import { orderEntryShares } from '../../domain/order-entry-shares.util';
import { orderEntryControls, type OrderEntryControls } from './order-entry.form';

/**
 * ============================================================================
 * 📥 LE FORMULAIRE D'UNE LISTE DE LATENTS
 * Les latents d'un côté, sous forme de `FormArray` : l'éditeur de stratégie
 * tient la liste, la fiche d'un ordre (`OrderEditorComponent`) en édite un.
 * ============================================================================
 */

export type LatentEntryGroup = FormGroup<OrderEntryControls<CarriedLatentFields>>;

export type LatentList = FormArray<LatentEntryGroup>;

/** La borne d'un côté : ses latents sans condition n'engagent pas plus que l'allocation de la paire. */
const MAX_SIDE_LATENT_PERCENT = 100;

/**
 * Les latents **sans condition** d'un côté dépassent-ils l'allocation ensemble ? Ils sont toujours au
 * carnet ensemble, et une bougie qui les traverse tous les remplit tous. Ceux qu'une condition
 * commande ne comptent pas depuis les types partagés 0.61.0 : le bot partage l'allocation à chaque
 * passage (`nest-trading-bot/docs/known-gaps.md`, « Deux latents de 100 % d'un même côté »).
 */
const latentShareValidator: ValidatorFn = (control: AbstractControl): ValidationErrors | null => {
  if (!(control instanceof FormArray)) return null;
  const { always } = orderEntryShares((control as LatentList).getRawValue());
  return always > MAX_SIDE_LATENT_PERCENT ? { latentShareOver100: true } : null;
};

/** Une ligne, depuis un latent rangé ou les valeurs d'un neuf. */
export function latentEntryGroup(entry?: Partial<LatentOrderEntry>): LatentEntryGroup {
  return new FormGroup(orderEntryControls(toLatentEntryForm(entry)));
}

/** La liste d'un côté, avec la borne de 100 % sur ses latents sans condition. */
export function latentList(entries: readonly Partial<LatentOrderEntry>[]): LatentList {
  return new FormArray(
    entries.map((entry) => latentEntryGroup(entry)),
    [latentShareValidator],
  );
}

/** Les latents que la liste décrit, prêts à ranger dans un côté. */
export function latentListValue(list: LatentList): LatentOrderEntry[] {
  return list.getRawValue().map(toLatentEntry);
}
