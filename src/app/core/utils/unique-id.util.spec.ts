import { uniqueId } from './unique-id.util';

describe('uniqueId', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('prefixes a random UUID when the platform has one', () => {
    expect(uniqueId('hl_')).toMatch(
      /^hl_[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/,
    );
  });

  it('never repeats itself', () => {
    const ids = new Set(Array.from({ length: 1000 }, () => uniqueId('ema-')));

    expect(ids.size).toBe(1000);
  });

  // Une WebView sans `randomUUID` ne doit pas retomber sur l'ancien identifiant, l'heure et un
  // compteur seuls : deux appareils lancés à la même milliseconde l'auraient partagé.
  it('falls back to time, randomness and a counter without randomUUID', () => {
    vi.stubGlobal('crypto', {});

    const first = uniqueId('ema-');
    const second = uniqueId('ema-');

    expect(first).toMatch(/^ema-[0-9a-z]+-[0-9a-z]+-\d+$/);
    expect(second).not.toBe(first);
  });
});
