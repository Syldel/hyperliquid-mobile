import {
  AbstractControl,
  FormArray,
  FormControl,
  FormGroup,
  ValidationErrors,
  ValidatorFn,
  Validators,
} from '@angular/forms';
import type { DistanceUnit, LatentOrderEntry, PriceAnchor } from '@syldel/trading-shared-types';
import {
  activeLatentShare,
  toLatentEntry,
  toLatentEntryForm,
  type CarriedLatentFields,
} from '../../domain/latent-entry-form.util';
import { MAX_DISTANCE_BY_UNIT } from '../protection-list-editor/protection-list.form';

/**
 * ============================================================================
 * 📥 LE FORMULAIRE D'UNE LISTE DE LATENTS
 * Les latents d'un côté, sous forme de `FormArray`, tels que
 * `LatentListEditorComponent` les édite (étape 4c). Mêmes bornes de distance
 * que les protections ; la taille et la somme sont celles que la validation
 * partagée impose depuis 0.39.0, recopiées en pré-contrôle — le verdict du bot
 * à l'enregistrement reste celui qui fait autorité.
 * ============================================================================
 */

export type LatentEntryGroup = FormGroup<{
  anchor: FormControl<PriceAnchor>;
  distanceUnit: FormControl<DistanceUnit>;
  distanceValue: FormControl<number | string>;
  sizePercent: FormControl<number | string>;
  enabled: FormControl<boolean>;
  carried: FormControl<CarriedLatentFields>;
}>;

export type LatentList = FormArray<LatentEntryGroup>;

/** La borne d'un côté : ses latents actifs n'engagent pas plus que l'allocation de la paire. */
export const MAX_SIDE_LATENT_PERCENT = 100;

/**
 * Les latents actifs d'un côté dépassent-ils l'allocation ensemble ? Une bougie qui les traverse
 * tous les remplit tous avant le passage suivant (`nest-trading-bot/docs/known-gaps.md`, « Deux
 * latents d'un même côté s'annulaient l'un l'autre »).
 */
const latentShareValidator: ValidatorFn = (control: AbstractControl): ValidationErrors | null => {
  if (!(control instanceof FormArray)) return null;
  const share = activeLatentShare((control as LatentList).getRawValue());
  return share > MAX_SIDE_LATENT_PERCENT
    ? { latentShareOver100: { sum: Math.round(share * 10) / 10 } }
    : null;
};

/**
 * Le plafond d'une distance dans cette unité. Une unité servie par un bot plus récent, que ce
 * build ne connaît pas, n'a pas de plafond ici : le bot juge.
 */
export function maxDistanceFor(unit: DistanceUnit): number {
  return MAX_DISTANCE_BY_UNIT[unit] ?? Number.POSITIVE_INFINITY;
}

/** Une ligne, depuis un latent rangé ou les valeurs d'un neuf. */
export function latentEntryGroup(entry?: Partial<LatentOrderEntry>): LatentEntryGroup {
  const value = toLatentEntryForm(entry);
  const control = <T>(initial: T, validators: ValidatorFn[] = []) =>
    new FormControl<T>(initial, { nonNullable: true, validators });

  const distanceValidators = (unit: DistanceUnit) => [
    Validators.required,
    Validators.min(0.1),
    Validators.max(maxDistanceFor(unit)),
  ];
  const distanceUnit = control(value.distanceUnit, [Validators.required]);
  const distanceValue = control(value.distanceValue, distanceValidators(value.distanceUnit));
  // Le plafond suit l'unité choisie à l'écran. Celui des protections est lu à la construction et
  // reste figé (⚠️ dans `protection-list.form.ts`) : 30 % y est refusé si la ligne est née en ATR.
  // Les deux contrôles vivent et meurent ensemble : l'abonnement n'a rien à libérer.
  distanceUnit.valueChanges.subscribe((unit) => {
    distanceValue.setValidators(distanceValidators(unit));
    distanceValue.updateValueAndValidity({ emitEvent: false });
  });

  return new FormGroup({
    anchor: control(value.anchor),
    distanceUnit,
    distanceValue,
    // ]0, 100] côté bot ; 1 au plus bas ici, comme une protection. Plus strict que le bot, donc
    // jamais un refus qu'il ne ferait pas sur une valeur que ce formulaire laisse passer.
    sizePercent: control(value.sizePercent, [
      Validators.required,
      Validators.min(1),
      Validators.max(MAX_SIDE_LATENT_PERCENT),
    ]),
    enabled: control(value.enabled),
    carried: control(value.carried),
  });
}

/** La liste d'un côté, avec la borne de 100 % sur ses latents actifs. */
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
