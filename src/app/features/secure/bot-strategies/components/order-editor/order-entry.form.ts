import { FormControl, Validators, type ValidatorFn } from '@angular/forms';
import type { DistanceUnit, PriceAnchor } from '@syldel/trading-shared-types';

/**
 * ============================================================================
 * 📐 LES CHAMPS COMMUNS D'UN ORDRE
 * Ce qu'un latent et une protection ont en commun : une ancre, une distance,
 * une taille, un interrupteur, et ce que l'écran transporte sans l'éditer.
 *
 * Les bornes sont un pré-contrôle : le verdict du bot à l'enregistrement reste
 * celui qui fait autorité.
 * ============================================================================
 */

/** Les contrôles que les deux formulaires partagent ; `carried` a le type propre à chacun. */
export interface OrderEntryControls<Carried> {
  anchor: FormControl<PriceAnchor>;
  distanceUnit: FormControl<DistanceUnit>;
  /** `number | string` : un `ion-input type="number"` rend une chaîne dès la saisie. */
  distanceValue: FormControl<number | string>;
  sizePercent: FormControl<number | string>;
  enabled: FormControl<boolean>;
  carried: FormControl<Carried>;
}

export interface OrderEntryValue<Carried> {
  anchor: PriceAnchor;
  distanceUnit: DistanceUnit;
  distanceValue: number | string;
  sizePercent: number | string;
  enabled: boolean;
  carried: Carried;
}

/** Le plancher ne dépend pas de l'unité : une distance nulle est refusée par la validation partagée. */
export const MIN_DISTANCE = 0.1;

/**
 * Le plafond de la distance dépend de son unité : 20 ATR est un écart énorme, 20 % ne l'est pas.
 */
const MAX_DISTANCE_BY_UNIT: Record<DistanceUnit, number> = {
  ATR: 20,
  PERCENT: 100,
};

/**
 * Le plafond d'une distance dans cette unité. Une unité servie par un bot plus récent, que ce
 * build ne connaît pas, n'a pas de plafond ici : le bot juge.
 */
function maxDistanceFor(unit: DistanceUnit): number {
  return MAX_DISTANCE_BY_UNIT[unit] ?? Number.POSITIVE_INFINITY;
}

export function orderEntryControls<Carried>(
  value: OrderEntryValue<Carried>,
): OrderEntryControls<Carried> {
  const distanceValidators = (unit: DistanceUnit): ValidatorFn[] => [
    Validators.required,
    Validators.min(MIN_DISTANCE),
    Validators.max(maxDistanceFor(unit)),
  ];
  const distanceUnit = control(value.distanceUnit, [Validators.required]);
  const distanceValue = control(value.distanceValue, distanceValidators(value.distanceUnit));
  // Le plafond suit l'unité choisie à l'écran : lu une fois à la construction, il refusait 30 % sur
  // une protection née en ATR. Les deux contrôles vivent et meurent ensemble : rien à libérer.
  distanceUnit.valueChanges.subscribe((unit) => {
    distanceValue.setValidators(distanceValidators(unit));
    distanceValue.updateValueAndValidity({ emitEvent: false });
  });

  return {
    anchor: control(value.anchor),
    distanceUnit,
    distanceValue,
    // ]0, 100] côté bot ; 1 au plus bas ici. Plus strict que le bot, donc jamais un refus qu'il ne
    // ferait pas sur une valeur que ce formulaire laisse passer.
    sizePercent: control(value.sizePercent, [
      Validators.required,
      Validators.min(1),
      Validators.max(100),
    ]),
    enabled: control(value.enabled),
    carried: control(value.carried),
  };
}

/** Un contrôle qui revient à sa valeur de départ, jamais à `null`. */
export function control<T>(initial: T, validators: ValidatorFn[] = []): FormControl<T> {
  return new FormControl<T>(initial, { nonNullable: true, validators });
}

/** Un champ hors de ses bornes, et ce qu'il accepte. */
export interface OrderFieldProblem {
  field: 'distanceValue' | 'sizePercent';
  message: string;
}

/**
 * Ce qui empêche d'enregistrer cet ordre. La même phrase sert sous le champ, sur la ligne de l'ordre
 * et en tête de l'éditeur : un ordre se corrige dans sa fiche, donc loin du bouton qui le refuse.
 */
export function orderFieldProblems({
  distanceUnit,
  distanceValue,
  sizePercent,
}: Pick<
  OrderEntryControls<unknown>,
  'distanceUnit' | 'distanceValue' | 'sizePercent'
>): OrderFieldProblem[] {
  const max = maxDistanceFor(distanceUnit.value);
  return [
    ...(distanceValue.invalid
      ? [
          {
            field: 'distanceValue' as const,
            message: Number.isFinite(max)
              ? `Distance: between ${MIN_DISTANCE} and ${max}`
              : `Distance: at least ${MIN_DISTANCE}`,
          },
        ]
      : []),
    ...(sizePercent.invalid
      ? [{ field: 'sizePercent' as const, message: 'Size: between 1 and 100%' }]
      : []),
  ];
}
