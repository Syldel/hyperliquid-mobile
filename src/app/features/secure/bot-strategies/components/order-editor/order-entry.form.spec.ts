import type { DistanceUnit } from '@syldel/trading-shared-types';
import { latentEntryGroup } from './latent-list.form';
import { orderFieldProblems } from './order-entry.form';
import { protectiveEntryGroup } from './protection-list.form';

/** Les bornes communes aux latents et aux protections, et la phrase qui les dit. */
describe.each([
  ['latent entry', () => latentEntryGroup({ sizePercent: 50 }).controls],
  ['protection', () => protectiveEntryGroup({ sizePercent: 50 }).controls],
])('the fields of a %s', (_, controlsOf) => {
  const messages = (controls: ReturnType<typeof controlsOf>) =>
    orderFieldProblems(controls).map(({ message }) => message);

  it('has no problem with its default values', () => {
    expect(messages(controlsOf())).toEqual([]);
  });

  it('names what each field accepts', () => {
    const controls = controlsOf();
    controls.distanceValue.setValue('');
    controls.sizePercent.setValue(250);

    expect(messages(controls)).toEqual([
      'Distance: between 0.1 and 20',
      'Size: between 1 and 100%',
    ]);
  });

  // 30 % est une distance ordinaire ; 30 ATR, non. Une protection née en ATR refusait 30 % : son
  // plafond était lu une fois, à la construction.
  it('bounds the distance by the unit chosen on screen', () => {
    const controls = controlsOf();
    controls.distanceValue.setValue(30);
    expect(controls.distanceValue.valid).toBe(false);

    controls.distanceUnit.setValue('PERCENT');
    expect(controls.distanceValue.valid).toBe(true);

    controls.distanceValue.setValue(130);
    expect(messages(controls)).toEqual(['Distance: between 0.1 and 100']);
  });

  // Une unité servie par un bot plus récent : ce build n'invente pas son plafond, le bot juge.
  it('sets no upper bound on a unit this build does not know', () => {
    const controls = controlsOf();
    controls.distanceUnit.setValue('TICKS' as DistanceUnit);
    controls.distanceValue.setValue(5000);
    expect(controls.distanceValue.valid).toBe(true);

    controls.distanceValue.setValue(0);
    expect(messages(controls)).toEqual(['Distance: at least 0.1']);
  });
});
