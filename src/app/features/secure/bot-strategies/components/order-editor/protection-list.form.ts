import {
  AbstractControl,
  FormArray,
  FormControl,
  FormGroup,
  ValidationErrors,
  ValidatorFn,
  Validators,
} from '@angular/forms';
import type { FollowMode, ProtectiveOrderEntry, TpslType } from '@syldel/trading-shared-types';
import {
  CarriedProtectiveFields,
  protectionShares,
  toProtectiveEntries,
  toProtectiveEntryForm,
  type StoredProtectiveEntry,
} from '../../domain/protective-entry-form.util';
import { control, orderEntryControls, type OrderEntryControls } from './order-entry.form';

/**
 * ============================================================================
 * 🛡️ LE FORMULAIRE D'UNE LISTE DE PROTECTIONS
 * Les protections d'un côté, sous forme de `FormArray` : l'éditeur de
 * stratégie tient la liste, la fiche d'un ordre (`OrderEditorComponent`) en
 * édite une.
 * ============================================================================
 */

/**
 * Une ligne du formulaire. `carried` n'a pas de champ à l'écran : il transporte
 * ce que l'éditeur ne sait pas encore éditer — condition, champs d'un build plus
 * récent —, pour qu'enregistrer ne l'efface pas. Voir
 * `domain/protective-entry-form.util.ts`.
 *
 * Le typage n'est pas cosmétique : c'est lui qui permet à `getRawValue()` de
 * rendre exactement `ProtectiveEntryFormValue[]`, donc de se passer d'un
 * `as ProtectiveOrderEntry[]` qui affirmerait au compilateur ce que l'objet n'a
 * pas.
 */
export type ProtectiveEntryGroup = FormGroup<
  OrderEntryControls<CarriedProtectiveFields> & {
    tpsl: FormControl<TpslType>;
    followMode: FormControl<FollowMode>;
    boundedByEntry: FormControl<boolean>;
  }
>;

export type ProtectionList = FormArray<ProtectiveEntryGroup>;

/**
 * Les protections **sans condition** d'un type (tp ou sl) ne prennent pas plus de 100 % ensemble.
 * Ce qui compte et ce qui ne compte pas : `orderEntryShares`.
 */
function sizePercentSumValidator(type: TpslType): ValidatorFn {
  return (control: AbstractControl): ValidationErrors | null => {
    if (!(control instanceof FormArray)) return null;
    const { always } = protectionShares((control as ProtectionList).getRawValue(), type);
    return always > 100 ? { [`${type}SumExceeds100`]: true } : null;
  };
}

/** Une ligne, depuis une protection rangée ou les valeurs d'une nouvelle. */
export function protectiveEntryGroup(entry?: StoredProtectiveEntry): ProtectiveEntryGroup {
  const value = toProtectiveEntryForm(entry);
  return new FormGroup({
    ...orderEntryControls(value),
    tpsl: control(value.tpsl, [Validators.required]),
    followMode: control(value.followMode, [Validators.required]),
    boundedByEntry: control(value.boundedByEntry),
  });
}

/** La liste d'un côté, avec la borne de 100 % par type sur ses protections sans condition. */
export function protectionList(entries: readonly StoredProtectiveEntry[]): ProtectionList {
  return new FormArray(
    entries.map((entry) => protectiveEntryGroup(entry)),
    [sizePercentSumValidator('tp'), sizePercentSumValidator('sl')],
  );
}

/** Les protections que la liste décrit, prêtes à ranger dans un côté. */
export function protectionListValue(list: ProtectionList): ProtectiveOrderEntry[] {
  return toProtectiveEntries(list.getRawValue());
}
