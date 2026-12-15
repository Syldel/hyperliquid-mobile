let sequence = 0;

/**
 * Un identifiant unique **entre appareils**, préfixé (`ema-…`, `hl_…`).
 *
 * Les éléments d'un chart (indicateurs, niveaux) en reçoivent un depuis le 2026-12-15 : la
 * synchronisation avec le compte fusionnera deux versions d'un même chart en appariant ses
 * éléments par identifiant (`docs/watchlist/account-sync.md`). Avant, un indicateur recevait son nom
 * et quatre caractères aléatoires, et un niveau l'heure et un compteur repartant de zéro à chaque
 * lancement : uniques sur un appareil, pas entre deux.
 *
 * `crypto.randomUUID` quand il existe — toute WebView Android récente, dans le contexte sécurisé que
 * Capacitor sert (`https://localhost`). Sinon l'heure, un tirage aléatoire et un compteur : une
 * collision demanderait le même tirage, la même milliseconde et le même rang, sur deux appareils.
 */
export function uniqueId(prefix: string): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}${crypto.randomUUID()}`;
  }

  sequence += 1;
  const random = Math.random().toString(36).slice(2, 12);
  return `${prefix}${Date.now().toString(36)}-${random}-${sequence}`;
}
