import type { SyncEvent } from './synced-collection.util';

/**
 * ============================================================================
 * 🗒️ LE JOURNAL DE LA SYNCHRONISATION, EN PHRASES
 *
 * Commun à la bibliothèque de stratégies et à la watchlist (étape 5e, 2026-12-21) : le journal
 * est le même, ses événements aussi. Seul le nom de la collection change, là où une phrase la
 * nomme.
 * ============================================================================
 */

/** Ce qu'une phrase du journal appelle la collection synchronisée. */
export type SyncedCollectionName = 'library' | 'watchlist';

/** Une ligne du journal, en une phrase. */
export function describeSyncEvent(event: SyncEvent, collection: SyncedCollectionName): string {
  const name = `“${event.name}”`;
  switch (event.kind) {
    case 'joined':
      return `Joined the account at ${event.name}${event.detail ? `: ${event.detail}` : ''}.`;
    case 'added-from-account':
      return `${name} arrived from the account.`;
    case 'updated-from-account':
      return `${name} was updated from the account${event.detail ? ` (${event.detail})` : ''}.`;
    case 'deleted-on-account':
      return `${name} was deleted on another device, and removed here.`;
    case 'kept-as-copy':
      return `${name}: ${event.detail ?? 'kept as a copy'}.`;
    case 'deletion-not-applied':
      return `${name} was not deleted: it was ${event.detail ?? 'changed elsewhere'}.`;
    // Les règles des charts, jamais produites par la bibliothèque : une stratégie en conflit est
    // gardée en copie.
    case 'merged':
      return `${name} was changed here and on another device, and merged${event.detail ? `: ${event.detail}` : ''}.`;
    case 'conflict':
      return `${name} was changed here and on another device: choose which to keep${event.detail ? ` (${event.detail})` : ''}.`;
    case 'conflict-resolved':
      return `${name}: conflict settled${event.detail ? `, ${event.detail}` : ''}.`;
    case 'kept-after-deletion':
      return `${name} was deleted on another device, but changed here: kept, and sent back.`;
    case 'removed-not-on-account':
      return `${name} was no longer on the account, and was removed here.`;
    case 'sent-back':
      return `${name} was no longer on the account, and was sent back to it.`;
    case 'service-changed':
      return `The user service changed to ${event.name}${event.detail ? ` (${event.detail})` : ''}: the ${collection} has to join that account.`;
  }
}

/** L'heure seule aujourd'hui, la date et l'heure sinon — à la minute, à l'heure de l'appareil. */
export function formatSyncTime(at: number, now: number): string {
  const date = new Date(at);
  const pad = (value: number) => String(value).padStart(2, '0');
  const time = `${pad(date.getHours())}:${pad(date.getMinutes())}`;
  return new Date(now).toDateString() === date.toDateString()
    ? `at ${time}`
    : `on ${pad(date.getMonth() + 1)}-${pad(date.getDate())} at ${time}`;
}
