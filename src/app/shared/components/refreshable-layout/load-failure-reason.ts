import { HttpErrorResponse } from '@angular/common/http';
import { StoredDataError } from '@storage/stored-data-error';

/** Pourquoi une page n'a pas pu se charger, dit à l'utilisateur. Le détail technique part en console. */
export function loadFailureReason(error: unknown): string {
  // Écrite pour l'utilisateur : la cause est sur l'appareil, pas sur le réseau.
  if (error instanceof StoredDataError) return error.message;
  if (!(error instanceof HttpErrorResponse) || error.status === 200) {
    return 'The answer could not be read.';
  }
  switch (error.status) {
    case 0:
      return 'No connection, or the server did not answer.';
    case 401:
      return 'Your session has expired. Sign in again.';
    // Réessayer aussitôt prolongerait le refus d'Hyperliquid.
    case 429:
      return 'Too many requests. Wait a minute before you retry.';
    default:
      return `The server answered with an error (${error.status}).`;
  }
}
