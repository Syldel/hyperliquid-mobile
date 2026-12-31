import type { NoticeTone } from '@shared/components/notice/notice.component';
import { loadFailureReason } from '@shared/components/refreshable-layout/load-failure-reason';

/** Ce que le chart affiche à la place des bougies quand il n'en a aucune à montrer. */
export interface ChartFailure {
  tone: NoticeTone;
  title: string;
  detail: string;
}

/**
 * Hyperliquid a répondu, et il n'a rien : une paire trop récente, ou une fenêtre sans échange. Ce n'est
 * pas une panne, et l'annoncer comme telle enverrait chercher du côté du réseau.
 */
export const NO_CANDLES: ChartFailure = {
  tone: 'info',
  title: 'No candles for this period',
  detail: 'Hyperliquid has none on this interval. Try a longer period or another interval.',
};

/** La lecture a échoué : la même raison que les pages de liste, qui dit aussi quand attendre. */
export function chartReadFailure(error: unknown): ChartFailure {
  return {
    tone: 'danger',
    title: 'The chart could not be loaded',
    detail: loadFailureReason(error),
  };
}
