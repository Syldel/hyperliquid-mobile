import {
  pendingCount,
  unreadJournal,
  type SyncEvent,
  type WalletLibrary,
} from './library-state.util';
import type { JoinOutcome, JoinPlan, LibrarySyncPhase } from './library-sync.util';

/**
 * ============================================================================
 * 🏷️ CE QUE L'ÉCRAN DIT DE LA SYNCHRONISATION
 *
 * Une phrase et, au plus, un geste. « Non synchronisé » est l'état courant —
 * le jeton ne vit qu'une heure (décidé le 2026-11-27) — : la phrase dit donc
 * ce qui attend, jamais « erreur » pour une simple absence de jeton.
 * ============================================================================
 */

/** Ce que le bouton de la ligne d'état propose. */
export type SyncAction =
  | 'sign-in'
  | 'sync'
  | 'retry'
  /** Voir le plan de jonction, et l'accepter. */
  | 'review-join'
  /** Décider des documents que le compte n'a plus. */
  | 'review-missing';

export interface SyncStatus {
  text: string;
  tone: 'neutral' | 'warning' | 'danger';
  action: SyncAction | null;
}

export interface SyncStatusInput {
  loggedIn: boolean;
  library: WalletLibrary;
  phase: LibrarySyncPhase;
  problems: number;
  missing: number;
  now: number;
}

export function syncStatusOf(input: SyncStatusInput): SyncStatus {
  const { loggedIn, library, phase, problems, missing, now } = input;
  const pending = pendingCount(library);
  const lastSyncedAt = library.account?.lastSyncedAt ?? null;

  if (!loggedIn) {
    if (library.account === null) {
      return {
        text:
          library.entries.length === 0
            ? 'Not linked to your account yet'
            : 'On this device only — not on your account yet',
        tone: 'neutral',
        action: 'sign-in',
      };
    }
    if (pending > 0) {
      return {
        text: `${changes(pending)} not on your account yet`,
        tone: 'neutral',
        action: 'sign-in',
      };
    }
    return {
      text:
        lastSyncedAt === null
          ? 'Not synced yet'
          : `Last synced ${formatSyncTime(lastSyncedAt, now)}`,
      tone: 'neutral',
      action: 'sign-in',
    };
  }

  switch (phase.kind) {
    case 'syncing':
      return { text: 'Syncing…', tone: 'neutral', action: null };
    case 'join-needed': {
      const toSend = phase.plan.local.filter(
        ({ outcome }) => outcome === 'added' || outcome === 'kept-as-copy',
      ).length;
      return {
        text: `${strategies(toSend)} on this device ${toSend === 1 ? 'is' : 'are'} not on your account yet`,
        tone: 'warning',
        action: 'review-join',
      };
    }
    case 'signed-out':
      return {
        text: 'The account refused the session — sign in again',
        tone: 'warning',
        action: 'sign-in',
      };
    case 'failed':
      return { text: `Sync failed: ${phase.message}`, tone: 'danger', action: 'retry' };
    case 'synced':
    case 'idle':
      break;
  }

  if (missing > 0) {
    return {
      text: `${strategies(missing)} synced before ${missing === 1 ? 'is' : 'are'} no longer on your account`,
      tone: 'warning',
      action: 'review-missing',
    };
  }
  if (problems > 0) {
    return {
      text: `${strategies(problems)} could not be sent — see below`,
      tone: 'warning',
      action: 'retry',
    };
  }
  if (phase.kind === 'synced') {
    const unread = unreadJournal(library);
    return {
      text:
        `Synced ${formatSyncTime(phase.at, now)}` +
        (unread > 0
          ? ` · ${unread === 1 ? '1 new entry' : `${unread} new entries`} in the log`
          : ''),
      tone: 'neutral',
      action: null,
    };
  }
  return {
    text:
      pending > 0
        ? `${changes(pending)} not sent yet`
        : lastSyncedAt === null
          ? 'Not synced yet'
          : `Last synced ${formatSyncTime(lastSyncedAt, now)}`,
    tone: 'neutral',
    action: 'sync',
  };
}

/**
 * Ce que la jonction fera, avant qu'on l'accepte : ce qui part, ce qui est déjà là, ce qui devient
 * une copie et pourquoi. Une copie qui apparaîtrait sans avoir été annoncée serait une surprise.
 */
export function describeJoinPlan(plan: JoinPlan): string {
  const count = (outcome: JoinOutcome) =>
    plan.local.filter((entry) => entry.outcome === outcome).length;
  const added = count('added');
  const copied = count('kept-as-copy');
  const present = count('already-present');
  const deleted = count('deleted-on-account');
  const arriving = plan.fromAccount.length;

  const parts: string[] = [];
  if (added > 0) parts.push(`${strategies(added)} will be sent to your account`);
  if (copied > 0) {
    parts.push(
      `${strategies(copied)} will be kept as a copy under a new id, the account holding a ` +
        `different strategy under ${copied === 1 ? 'its' : 'their'} id`,
    );
  }
  if (present > 0) parts.push(`${present} ${present === 1 ? 'is' : 'are'} already there`);
  if (deleted > 0) {
    parts.push(
      `${deleted} ${deleted === 1 ? 'was' : 'were'} deleted on another device, and will be removed here`,
    );
  }
  if (arriving > 0) parts.push(`${strategies(arriving)} from your account will be added here`);
  return `${parts.join('; ')}.`;
}

/** Une ligne du journal, en une phrase. */
export function describeSyncEvent(event: SyncEvent): string {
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
    // gardée en copie. Décrites quand même, le journal étant commun.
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
      return `The user service changed to ${event.name}${event.detail ? ` (${event.detail})` : ''}: the library has to join that account.`;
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

function changes(count: number): string {
  return count === 1 ? '1 change' : `${count} changes`;
}

function strategies(count: number): string {
  return count === 1 ? '1 strategy' : `${count} strategies`;
}
