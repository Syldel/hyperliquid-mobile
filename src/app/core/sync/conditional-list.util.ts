import { HttpErrorResponse, type HttpResponse } from '@angular/common/http';
import { catchError, map, throwError, type Observable } from 'rxjs';

/**
 * ============================================================================
 * 🏷️ LA LECTURE CONDITIONNELLE D'UNE LISTE DU COMPTE (étape 5c, 2026-12-17)
 *
 * Une lecture sans changement ne rapporte rien : l'app renvoie l'ETag de la
 * dernière liste appliquée (`If-None-Match`), et le compte répond `304` sans
 * corps si rien n'a bougé — la requête conditionnelle de HTTP. Voir « La
 * lecture conditionnelle (ETag) » dans `docs/watchlist/account-sync.md`.
 *
 * Trois choses qu'on ne devine pas, lues à la source :
 *
 * - **Angular tient un `304` pour une erreur** : `HttpXhrBackend` ne déclare
 *   réussi qu'un statut de 200 à 299, et rend un `HttpErrorResponse` au corps
 *   `null` (lu dans `@angular/common` 21.2) ;
 * - **le navigateur ne résout pas ce `304` lui-même** : une requête qui porte
 *   `If-None-Match` passe en mode de cache `no-store` (Fetch, « cache mode »,
 *   lu le 2026-12-17). Le `304` arrive donc à l'app ;
 * - **l'ETag n'est lisible d'une autre origine que si le compte l'expose**
 *   (`Access-Control-Expose-Headers`) : il n'est pas parmi les en-têtes de
 *   réponse que CORS laisse lire d'office (Fetch, « CORS-safelisted
 *   response-header name »). Sans lui, chaque lecture rendrait la liste
 *   entière, en silence — d'où l'avertissement du moteur.
 * ============================================================================
 */

/** Ce qu'une lecture conditionnelle rend : la liste et son ETag, ou rien de changé. */
export type ListReply<R> =
  | { kind: 'list'; records: R[]; etag: string | null }
  /** `304` : la liste est celle dont l'ETag a été envoyé. */
  | { kind: 'unchanged' };

/** Les en-têtes d'une lecture conditionnelle : aucun sans ETag, et la liste entière revient. */
export function conditionalHeaders(etag: string | null): Record<string, string> {
  return etag === null ? {} : { 'If-None-Match': etag };
}

/**
 * Lit la réponse d'une lecture faite avec `conditionalHeaders(sentEtag)` et `observe: 'response'`.
 *
 * Un `304` sans ETag envoyé ne répond à aucune question : il lève, au lieu de laisser croire que
 * la liste n'a pas changé. Toute autre erreur passe telle quelle.
 */
export function conditionalList<R>(
  response$: Observable<HttpResponse<R[]>>,
  sentEtag: string | null,
): Observable<ListReply<R>> {
  return response$.pipe(
    map((response): ListReply<R> => {
      if (!Array.isArray(response.body)) {
        throw new Error(`The account answered ${response.status} without a list.`);
      }
      return { kind: 'list', records: response.body, etag: response.headers.get('ETag') };
    }),
    catchError((error: unknown) => {
      if (error instanceof HttpErrorResponse && error.status === 304) {
        return sentEtag === null
          ? throwError(() => new Error('The account answered 304 to a read that sent no ETag.'))
          : [{ kind: 'unchanged' } as const];
      }
      return throwError(() => error);
    }),
  );
}
