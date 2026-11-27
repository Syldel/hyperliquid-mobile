import type { LatentOrderEntry, LogicalGroup } from '@syldel/trading-shared-types';
import { activeLatentShare, toLatentEntry, toLatentEntryForm } from './latent-entry-form.util';

/**
 * L'éditeur de latents (étape 4c) n'édite que l'ancre, la distance, la taille et l'interrupteur.
 * Ces tests tiennent qu'ouvrir puis enregistrer un latent n'en perd ni n'en invente rien.
 */

const CONDITION: LogicalGroup = { type: 'logical', operator: 'AND', conditions: [] };

const LATENT: LatentOrderEntry = {
  orderType: 'limit',
  anchor: { source: 'MARKET' },
  distance: { unit: 'PERCENT', value: 2 },
  sizePercent: 40,
};

describe('toLatentEntryForm / toLatentEntry', () => {
  it('gives back a stored latent unchanged when nothing is edited', () => {
    expect(toLatentEntry(toLatentEntryForm(LATENT))).toEqual(LATENT);
  });

  // Le bot l'évalue avant de poser l'ordre : la perdre rendrait l'ordre inconditionnel.
  it('keeps the condition, which the editor does not show', () => {
    const conditional = { ...LATENT, condition: CONDITION };

    expect(toLatentEntry(toLatentEntryForm(conditional)).condition).toBe(CONDITION);
  });

  // Le bot refuse un latent à déclencheur ; le réécrire en limite changerait ce qu'il fait.
  it('keeps an order type the bot refuses, rather than turning it into a limit', () => {
    const trigger = { ...LATENT, orderType: 'trigger_market' as const };

    expect(toLatentEntry(toLatentEntryForm(trigger)).orderType).toBe('trigger_market');
  });

  it('keeps a field from a newer build', () => {
    const newer = { ...LATENT, postOnly: true } as LatentOrderEntry;

    expect(toLatentEntry(toLatentEntryForm(newer))).toEqual(newer);
  });

  it('makes a new latent a limit order on the market, one ATR away', () => {
    const value = toLatentEntryForm();

    expect(value.carried.orderType).toBe('limit');
    expect(value.anchor).toEqual({ source: 'MARKET' });
    expect([value.distanceUnit, value.distanceValue]).toEqual(['ATR', 1]);
  });

  // Le bot lisait une taille absente comme 100 % ; la validation la refuse depuis 0.39.0.
  it('leaves a missing size empty instead of inventing one', () => {
    const { sizePercent: _size, ...withoutSize } = LATENT;

    expect(toLatentEntryForm(withoutSize).sizePercent).toBe('');
  });

  it('writes false on a latent switched off, and no flag on an active one that had none', () => {
    const off = toLatentEntryForm(LATENT);
    off.enabled = false;

    expect(toLatentEntry(off).enabled).toBe(false);
    expect('enabled' in toLatentEntry(toLatentEntryForm(LATENT))).toBe(false);
    expect(toLatentEntry(toLatentEntryForm({ ...LATENT, enabled: true })).enabled).toBe(true);
  });

  it('turns the typed strings of the form back into numbers', () => {
    const value = toLatentEntryForm(LATENT);
    value.distanceValue = '1.5';
    value.sizePercent = '25';

    expect(toLatentEntry(value)).toMatchObject({
      distance: { unit: 'PERCENT', value: 1.5 },
      sizePercent: 25,
    });
  });
});

describe('activeLatentShare', () => {
  // Un latent éteint n'est pas posé : il n'engage rien (`LATENT_SIZE_OVER_ALLOCATION`).
  it('adds up the active latents only', () => {
    const off = { ...toLatentEntryForm({ ...LATENT, sizePercent: 70 }), enabled: false };

    expect(activeLatentShare([toLatentEntryForm(LATENT), toLatentEntryForm(LATENT), off])).toBe(80);
  });

  it('counts an empty size as nothing', () => {
    expect(activeLatentShare([{ ...toLatentEntryForm(LATENT), sizePercent: '' }])).toBe(0);
  });
});
