import { HttpErrorResponse } from '@angular/common/http';
import { chartReadFailure, NO_CANDLES } from './chart-failure.util';

describe('chart failure', () => {
  it('says why the candles could not be read', () => {
    expect(chartReadFailure(new HttpErrorResponse({ status: 0 }))).toEqual({
      tone: 'danger',
      title: 'The chart could not be loaded',
      detail: 'No connection, or the server did not answer.',
    });
  });

  // Réessayer aussitôt prolongerait le refus d'Hyperliquid.
  it('asks to wait when Hyperliquid refuses for too many requests', () => {
    expect(chartReadFailure(new HttpErrorResponse({ status: 429 })).detail).toContain(
      'Wait a minute',
    );
  });

  it('does not present a period without candles as a failure', () => {
    expect(NO_CANDLES.tone).toBe('info');
  });
});
