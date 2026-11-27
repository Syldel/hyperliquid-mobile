import type { LatentOrderEntry } from '@syldel/trading-shared-types';
import { latentEntryGroup, latentList, latentListValue } from './latent-list.form';

/**
 * Le pré-contrôle des latents d'un côté : les bornes que la validation partagée impose depuis
 * 0.39.0 (taille dans ]0, 100], latents actifs ≤ 100 % ensemble), et le plafond de distance de
 * l'unité choisie.
 */

const latent = (sizePercent: number, extra: Partial<LatentOrderEntry> = {}): LatentOrderEntry => ({
  orderType: 'limit',
  anchor: { source: 'MARKET' },
  distance: { unit: 'ATR', value: 1 },
  sizePercent,
  ...extra,
});

describe('latentList', () => {
  it('accepts latents of one side that engage the allocation exactly', () => {
    expect(latentList([latent(60), latent(40)]).valid).toBe(true);
  });

  it('refuses active latents that engage more than the allocation together, and says how much', () => {
    const list = latentList([latent(60), latent(50)]);

    expect(list.errors).toEqual({ latentShareOver100: { sum: 110 } });
  });

  it('leaves a latent switched off out of the sum', () => {
    expect(latentList([latent(100), latent(100, { enabled: false })]).valid).toBe(true);
  });

  it('refuses a size outside 1 – 100, and an empty one', () => {
    for (const size of [0, 101]) {
      expect(latentEntryGroup(latent(size)).controls.sizePercent.valid).toBe(false);
    }
    const { sizePercent: _size, ...withoutSize } = latent(1);
    expect(latentEntryGroup(withoutSize).controls.sizePercent.valid).toBe(false);
  });

  it('gives back the latents it was built from', () => {
    const entries = [latent(60), latent(40, { enabled: false })];

    expect(latentListValue(latentList(entries))).toEqual(entries);
  });
});

describe('latentEntryGroup', () => {
  // 30 % est une distance ordinaire ; 30 ATR, non. Le plafond suit l'unité choisie à l'écran.
  it('bounds the distance by the unit chosen on screen', () => {
    const group = latentEntryGroup(latent(50));
    group.controls.distanceValue.setValue(30);
    expect(group.controls.distanceValue.valid).toBe(false);

    group.controls.distanceUnit.setValue('PERCENT');

    expect(group.controls.distanceValue.valid).toBe(true);
  });
});
