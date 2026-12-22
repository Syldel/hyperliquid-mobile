import type { SyncPhase } from '@sync/sync-pass.util';
import { formatSyncTime } from '@sync/sync-journal-wording.util';
import { liveEntries, unreadJournal } from '@sync/synced-collection.util';
import { INTERVAL_LABELS, type WatchlistItem } from '../models/watchlist-item.model';
import { describeMergeNote, type ElementName } from './chart-merge.util';
import { chartConflictsOf, type ChartJoinPlan } from './chart-sync.util';
import type { WalletWatchlist } from './watchlist-store.util';

/**
 * ============================================================================
 * 🏷️ CE QUE LA WATCHLIST DIT DE SA SYNCHRONISATION (étape 5e, 2026-12-21)
 *
 * Décidé avec l'utilisateur le 2026-12-21 : **la ligne d'état n'apparaît que lorsqu'il faut agir**.
 * Le cas courant est un seul appareil et un jeton d'une heure : une ligne permanente dirait presque
 * toujours « pas encore sur le compte · Sign in », vrai mais gênant. Le reste du temps, une icône
 * de l'en-tête porte l'état, et le journal qu'elle ouvre le dit en clair.
 *
 * Rien d'un échec n'est caché pour autant : un conflit, un choix de jonction, un refus du compte,
 * un échec, une session refusée et un chart absent du compte font tous apparaître la ligne. Seul
 * « pas encore envoyé » reste discret, sur l'icône et sur la carte.
 * ============================================================================
 */

/** Le geste que la ligne propose. */
export type ChartSyncAction =
  | { kind: 'sign-in' }
  | { kind: 'retry' }
  /** Voir le plan de jonction, et choisir pour chaque paire qui diffère. */
  | { kind: 'review-join' }
  /** Décider des charts que le compte n'a plus. */
  | { kind: 'review-missing' }
  /** Ouvrir le chart dont un conflit attend un choix : c'est là qu'il se tranche. */
  | { kind: 'open-chart'; coin: string };

export interface ChartSyncLine {
  text: string;
  tone: 'warning' | 'danger';
  action: ChartSyncAction;
}

/** L'état que l'icône de l'en-tête montre. */
export type ChartSyncIcon =
  /** La watchlist n'a pas encore rejoint le compte. */
  | 'local'
  | 'syncing'
  /** Des charts attendent d'être envoyés. */
  | 'not-sent'
  | 'synced'
  /** La ligne d'état est affichée. */
  | 'attention';

export interface ChartSyncView {
  /** La ligne d'état, ou `null` : rien ne demande d'agir. */
  line: ChartSyncLine | null;
  icon: ChartSyncIcon;
  /** Ce que dit l'icône : son libellé, et la phrase en tête du journal. */
  summary: string;
}

/** La marque d'une carte, la plus grave d'abord. */
export type ChartMark = 'conflict' | 'refused' | 'not-sent';

export interface ChartSyncInput {
  loggedIn: boolean;
  watchlist: WalletWatchlist;
  phase: SyncPhase<ChartJoinPlan>;
  /** Les charts que le contrôle du contrat ou le compte n'acceptent pas, avec la raison. */
  problems: ReadonlyMap<string, string>;
  /** Synchronisés autrefois, absents du compte sans trace. */
  missing: readonly WatchlistItem[];
  now: number;
}

export function chartSyncViewOf(input: ChartSyncInput): ChartSyncView {
  const line = attentionLine(input);
  if (line !== null) return { line, icon: 'attention', summary: line.text };

  const { loggedIn, watchlist, phase, now } = input;
  if (loggedIn && phase.kind === 'syncing') {
    return { line: null, icon: 'syncing', summary: 'Syncing with your account…' };
  }
  if (watchlist.account === null) {
    return {
      line: null,
      icon: 'local',
      summary:
        liveEntries(watchlist).length === 0
          ? 'Not linked to your account yet.'
          : loggedIn
            ? 'On this device only: not on your account yet.'
            : 'On this device only: sign in to keep it on your account.',
    };
  }

  const waiting = notSentCoins(watchlist).length;
  if (waiting > 0) {
    return {
      line: null,
      icon: 'not-sent',
      summary: loggedIn
        ? `${charts(waiting)} not sent yet.`
        : `${charts(waiting)} not on your account yet: sign in to send ${waiting === 1 ? 'it' : 'them'}.`,
    };
  }

  const unread = unreadJournal(watchlist);
  const news = unread === 0 ? '' : ` ${unread === 1 ? '1 new entry' : `${unread} new entries`}.`;
  if (loggedIn && phase.kind === 'synced') {
    return {
      line: null,
      icon: 'synced',
      summary: `Synced ${formatSyncTime(phase.at, now)}.${news}`,
    };
  }
  if (loggedIn && phase.kind === 'sent') {
    return {
      line: null,
      icon: 'synced',
      summary: `Sent to your account ${formatSyncTime(phase.at, now)}.${news}`,
    };
  }
  const lastSyncedAt = watchlist.account.lastSyncedAt;
  return {
    line: null,
    icon: 'synced',
    summary:
      (lastSyncedAt === null
        ? 'On your account, not read back yet.'
        : `Last synced ${formatSyncTime(lastSyncedAt, now)}.`) + news,
  };
}

/**
 * Ce qui demande d'agir, le plus urgent d'abord. Une jonction en attente bloque tout envoi ; une
 * session refusée ou un échec arrêtent le passage ; un conflit, un chart absent du compte ou refusé
 * ne bloquent que lui.
 *
 * Sans session, seuls les conflits comptent : ils sont rangés ici et se tranchent hors ligne. La
 * phase, les refus et les absents décrivent le dernier passage, et « Retry » n'y ferait rien.
 */
function attentionLine(input: ChartSyncInput): ChartSyncLine | null {
  const { loggedIn, watchlist, phase, problems, missing } = input;

  if (loggedIn && phase.kind === 'join-needed') {
    const differing = phase.plan.local
      .filter((pair) => pair.outcome === 'differs')
      .map((pair) => pair.coin);
    return {
      text: `${namesOf(differing)} ${differing.length === 1 ? 'differs' : 'differ'} on your account: choose which to keep.`,
      tone: 'warning',
      action: { kind: 'review-join' },
    };
  }
  if (loggedIn && phase.kind === 'signed-out') {
    return {
      text: 'The account refused the session: sign in again.',
      tone: 'warning',
      action: { kind: 'sign-in' },
    };
  }
  if (loggedIn && phase.kind === 'failed') {
    return { text: `Sync failed: ${phase.message}`, tone: 'danger', action: { kind: 'retry' } };
  }

  const conflicts = conflictCoins(watchlist);
  if (conflicts.length > 0) {
    return {
      text: `${namesOf(conflicts)} changed here and on another device: ${conflicts.length === 1 ? 'it waits' : 'they wait'} for your choice.`,
      tone: 'warning',
      action: { kind: 'open-chart', coin: conflicts[0] },
    };
  }
  if (!loggedIn) return null;

  if (missing.length > 0) {
    const coins = missing.map((item) => item.coin);
    return {
      text: `${namesOf(coins)} ${coins.length === 1 ? 'was' : 'were'} synced before and ${coins.length === 1 ? 'is' : 'are'} no longer on your account.`,
      tone: 'warning',
      action: { kind: 'review-missing' },
    };
  }
  if (problems.size > 0) {
    const coins = [...problems.keys()];
    const reasons = [...new Set(problems.values())].join(' ');
    return {
      text: `${namesOf(coins)} could not be sent: ${reasons}`,
      tone: 'warning',
      action: { kind: 'retry' },
    };
  }
  return null;
}

/** La marque de chaque carte qui en porte une. */
export function chartMarksOf(
  watchlist: WalletWatchlist,
  problems: ReadonlyMap<string, string>,
): ReadonlyMap<string, ChartMark> {
  const marks = new Map<string, ChartMark>();
  for (const coin of notSentCoins(watchlist)) marks.set(coin, 'not-sent');
  for (const coin of problems.keys()) marks.set(coin, 'refused');
  for (const coin of conflictCoins(watchlist)) marks.set(coin, 'conflict');
  return marks;
}

/**
 * Ce qui attend un choix sur ce chart, une phrase par conflit avec ses deux valeurs : « Interval: 4H
 * here, 1D on the account ». Vide quand rien n'attend.
 */
export function conflictLinesOf(
  watchlist: WalletWatchlist,
  coin: string,
  strategyName: ElementName,
  expressionName: ElementName,
): string[] {
  const entry = liveEntries(watchlist).find((candidate) => candidate.document.coin === coin);
  if (entry === undefined) return [];
  return chartConflictsOf(entry).map((conflict) => {
    const text = describeMergeNote(conflict, strategyName, expressionName);
    return text.charAt(0).toUpperCase() + text.slice(1);
  });
}

/**
 * Une configuration de chart en une ligne, pour choisir entre deux à la jonction : l'intervalle, ce
 * qui est tracé, et quand elle a changé — c'est souvent l'heure qui décide.
 */
export function describeChartSetup(item: WatchlistItem, now: number): string {
  const { activeIndicators, strategyRefs, expressionRefs } = item.layout;
  const parts = [
    INTERVAL_LABELS[item.interval] ?? String(item.interval),
    activeIndicators.length === 0 ? 'no indicators' : count(activeIndicators.length, 'indicator'),
    ...(strategyRefs.length > 0 ? [count(strategyRefs.length, 'strategy', 'strategies')] : []),
    ...(expressionRefs.length > 0 ? [count(expressionRefs.length, 'expression')] : []),
  ];
  return `${parts.join(' · ')}, changed ${formatSyncTime(item.updatedAt, now)}`;
}

/**
 * Le reste d'un plan de jonction, en une phrase : ce qui part, ce qui est déjà là, ce qui arrive.
 * `null` quand il n'y a rien d'autre que les paires qui diffèrent.
 */
export function describeJoinRest(plan: ChartJoinPlan): string | null {
  const outcome = (kind: ChartJoinPlan['local'][number]['outcome']) =>
    plan.local.filter((pair) => pair.outcome === kind).length;
  const sent = outcome('send');
  const same = outcome('same');
  const newer = outcome('account-newer');
  const arriving = plan.fromAccount.length;

  const parts = [
    ...(sent > 0 ? [`${charts(sent)} will be sent to your account`] : []),
    ...(same > 0 ? [`${same} ${same === 1 ? 'is' : 'are'} already there`] : []),
    ...(newer > 0
      ? [`${charts(newer)} saved by a newer version of the app will be taken from your account`]
      : []),
    ...(arriving > 0 ? [`${charts(arriving)} from your account will be added here`] : []),
  ];
  return parts.length === 0 ? null : `Also: ${parts.join('; ')}.`;
}

/**
 * Ce qui attend d'être envoyé une fois la watchlist liée au compte. Un conflit y figure aussi, sans
 * que ça se voie : il fait toujours apparaître la ligne d'état, et sa marque passe devant.
 */
function notSentCoins(watchlist: WalletWatchlist): string[] {
  if (watchlist.account === null) return [];
  return liveEntries(watchlist)
    .filter((entry) => entry.pending !== 'none')
    .map((entry) => entry.document.coin);
}

function conflictCoins(watchlist: WalletWatchlist): string[] {
  return liveEntries(watchlist)
    .filter((entry) => chartConflictsOf(entry).length > 0)
    .map((entry) => entry.document.coin);
}

/** « BTC », « BTC and ETH », « BTC, ETH and 2 more ». */
function namesOf(coins: readonly string[]): string {
  if (coins.length <= 2) return coins.join(' and ');
  return `${coins.slice(0, 2).join(', ')} and ${coins.length - 2} more`;
}

function charts(n: number): string {
  return count(n, 'chart');
}

function count(n: number, one: string, many = `${one}s`): string {
  return `${n} ${n === 1 ? one : many}`;
}
