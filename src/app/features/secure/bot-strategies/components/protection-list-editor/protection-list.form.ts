import {
  AbstractControl,
  FormArray,
  FormControl,
  FormGroup,
  ValidationErrors,
  ValidatorFn,
  Validators,
} from '@angular/forms';
import type {
  DistanceUnit,
  FollowMode,
  PriceAnchor,
  ProtectiveOrderEntry,
  TpslType,
} from '@syldel/trading-shared-types';
import {
  CarriedProtectiveFields,
  toProtectiveEntries,
  toProtectiveEntryForm,
  type StoredProtectiveEntry,
} from '../../domain/protective-entry-form.util';

/**
 * ============================================================================
 * 🛡️ LE FORMULAIRE D'UNE LISTE DE PROTECTIONS
 * Les protections d'un côté, sous forme de `FormArray`, telles que
 * `ProtectionListEditorComponent` les édite. Sorti de `protective-modal` à
 * l'étape 4b : la modale et le builder construisent leurs listes ici, pour que
 * leurs bornes et leur somme soient les mêmes.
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
export type ProtectiveEntryGroup = FormGroup<{
  tpsl: FormControl<TpslType>;
  distanceUnit: FormControl<DistanceUnit>;
  distanceValue: FormControl<number | string>;
  sizePercent: FormControl<number | string>;
  anchor: FormControl<PriceAnchor>;
  followMode: FormControl<FollowMode>;
  boundedByEntry: FormControl<boolean>;
  enabled: FormControl<boolean>;
  carried: FormControl<CarriedProtectiveFields>;
}>;

export type ProtectionList = FormArray<ProtectiveEntryGroup>;

/**
 * Le plafond de la distance dépend de son unité : 20 ATR est un écart énorme,
 * 20 % ne l'est pas. Le plancher, lui, ne bouge pas — une distance nulle est
 * refusée par la validation partagée (`INVALID_DISTANCE_VALUE`).
 *
 * ⚠️ Lu à la construction du contrôle, donc figé quand l'unité change à l'écran.
 */
export const MAX_DISTANCE_BY_UNIT: Record<DistanceUnit, number> = {
  ATR: 20,
  PERCENT: 100,
};

/**
 * Vérifie que la somme des sizePercent pour un type donné (tp|sl) ≤ 100.
 * Appliqué sur le FormArray d'un côté.
 *
 * Les entrées désactivées n'y comptent pas : le bot ne les pose pas, elles ne
 * prennent donc aucune part de la position (`hl-protection.service.ts`, depuis
 * le 2026-11-23). Les compter interdirait de garder un jeu de réserve éteint.
 */
function sizePercentSumValidator(type: TpslType): ValidatorFn {
  return (control: AbstractControl): ValidationErrors | null => {
    if (!(control instanceof FormArray)) return null;
    const sum = (control.controls as FormGroup[])
      .filter((g) => g.get('tpsl')?.value === type && g.get('enabled')?.value !== false)
      .reduce((acc, g) => acc + (Number(g.get('sizePercent')?.value) || 0), 0);
    return sum > 100 ? { [`${type}SumExceeds100`]: { sum: Math.round(sum * 10) / 10 } } : null;
  };
}

/** Une ligne, depuis une protection rangée ou les valeurs d'une nouvelle. */
export function protectiveEntryGroup(entry?: StoredProtectiveEntry): ProtectiveEntryGroup {
  const value = toProtectiveEntryForm(entry);
  const control = <T>(initial: T, validators: ValidatorFn[] = []) =>
    new FormControl<T>(initial, { nonNullable: true, validators });

  return new FormGroup({
    tpsl: control(value.tpsl, [Validators.required]),
    distanceUnit: control(value.distanceUnit, [Validators.required]),
    distanceValue: control(value.distanceValue, [
      Validators.required,
      Validators.min(0.1),
      Validators.max(MAX_DISTANCE_BY_UNIT[value.distanceUnit]),
    ]),
    sizePercent: control(value.sizePercent, [
      Validators.required,
      Validators.min(1),
      Validators.max(100),
    ]),
    anchor: control(value.anchor),
    followMode: control(value.followMode, [Validators.required]),
    boundedByEntry: control(value.boundedByEntry),
    enabled: control(value.enabled),
    // Ce qui reste sans champ à l'écran — condition, drapeaux, champs d'un
    // build plus récent : le formulaire le rend tel quel.
    carried: control(value.carried),
  });
}

/** La liste d'un côté, avec la borne de 100 % par type. */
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
