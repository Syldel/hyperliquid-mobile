/** Ce qu'on sait, au moment de demander, de ce que supprimer une stratégie touche. */
export interface DeletionReach {
  /** Le compte la range : la suppression gagne les autres appareils. */
  onAccount: boolean;
  /** Les paires du bot tirées d'elle ; `null` si le compte n'a pas pu être lu. */
  pairs: readonly string[] | null;
  /** Les charts de cet appareil qui la montrent ; `null` s'ils n'ont pas pu être lus. */
  charts: readonly string[] | null;
}

/**
 * Ce que dit la confirmation d'une suppression, une phrase par ligne.
 *
 * Une paire garde sa **copie** : supprimer la stratégie n'arrête rien, et c'est ce qu'on craint
 * d'abord devant un bouton « Delete » quand le bot tourne. Faute de connaître les paires ou les
 * charts, la phrase reste vraie sans les nommer, plutôt que de laisser croire qu'il n'y en a pas.
 */
export function describeDeletion({ onAccount, pairs, charts }: DeletionReach): string[] {
  const lines = [
    onAccount
      ? 'It is deleted from your account and your other devices too. This cannot be undone.'
      : 'It is only on this device. This cannot be undone.',
  ];
  if (pairs === null || pairs.length > 0) {
    const names = pairs === null ? '' : ` (${pairs.join(', ')})`;
    lines.push(`Bot pairs made from it${names} keep their own copy: nothing changes for the bot.`);
  }
  if (charts === null) lines.push('Charts that show it lose it.');
  else if (charts.length > 0) lines.push(`Charts that lose it: ${charts.join(', ')}.`);
  return lines;
}
