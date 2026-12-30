import type { LatentOrderEntry, LogicalGroup } from '@syldel/trading-shared-types';
import { latentEntryGroup, latentList, latentListValue } from './latent-list.form';

/**
 * Le pré-contrôle des latents d'un côté : les bornes que la validation partagée impose (taille dans
 * ]0, 100], latents sans condition ≤ 100 % ensemble), et le plafond de distance de l'unité choisie.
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

  it('refuses latents without a condition that engage more than the allocation together', () => {
    expect(latentList([latent(60), latent(50)]).errors).toEqual({ latentShareOver100: true });
  });

  // Le bot les partage à chaque passage, dans l'ordre de la liste (`latent-share.ts`, 2026-12-30).
  it('accepts more than the allocation when a condition commands the entries', () => {
    const condition: LogicalGroup = { type: 'logical', operator: 'AND', conditions: [] };

    expect(latentList([latent(100, { condition }), latent(100, { condition })]).valid).toBe(true);
    expect(latentList([latent(100, { condition }), latent(100)]).valid).toBe(true);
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
