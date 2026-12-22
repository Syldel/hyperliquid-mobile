import {
  FORCED_REFRESH_COOLDOWN_MS,
  mayForceRefresh,
  watchlistRefreshCooldownMs,
} from './forced-refresh.util';

describe('mayForceRefresh', () => {
  const t0 = 1_800_000_000_000;

  it('lets the first forced refresh through', () => {
    expect(mayForceRefresh(t0, null, false)).toBe(true);
  });

  // Dans le délai, le cache sert des données qui ont moins de 10 s : celles du rafraîchissement précédent.
  it('holds a second one back within the cooldown', () => {
    expect(mayForceRefresh(t0 + FORCED_REFRESH_COOLDOWN_MS - 1, t0, false)).toBe(false);
  });

  it('lets it through once the cooldown has passed', () => {
    expect(mayForceRefresh(t0 + FORCED_REFRESH_COOLDOWN_MS, t0, false)).toBe(true);
  });

  // Un échec n'a rien rangé à resservir : retenir la nouvelle tentative laisserait l'écran en panne.
  it('never holds back a retry after a failure', () => {
    expect(mayForceRefresh(t0 + 1, t0, true)).toBe(true);
  });
});

describe('watchlistRefreshCooldownMs', () => {
  it('is the cooldown of a chart for a short list', () => {
    expect(watchlistRefreshCooldownMs(0)).toBe(FORCED_REFRESH_COOLDOWN_MS);
    expect(watchlistRefreshCooldownMs(2)).toBe(FORCED_REFRESH_COOLDOWN_MS);
  });

  // 22 de poids par carte, sur 1200 par minute et par IP : un bannissement couperait aussi le bot.
  it.each([5, 10, 30, 100])(
    'never lets a list of %i cards, pulled without a pause, use more than half of the limit',
    (cards) => {
      const pullsPerMinute = 60_000 / watchlistRefreshCooldownMs(cards);

      expect(pullsPerMinute * cards * 22).toBeLessThanOrEqual(600);
    },
  );
});
