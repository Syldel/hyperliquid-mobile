import { HttpErrorResponse } from '@angular/common/http';
import { StoredDataError } from '@storage/stored-data-error';
import { loadFailureReason } from './load-failure-reason';

describe('loadFailureReason', () => {
  // La cause est sur l'appareil : la dire comme une réponse réseau illisible enverrait chercher
  // du côté du serveur.
  it('says what is wrong with data stored on the device, in its own words', () => {
    const error = new StoredDataError('The watchlist was saved by a newer version of the app.');

    expect(loadFailureReason(error)).toBe('The watchlist was saved by a newer version of the app.');
  });

  it('keeps technical errors out of the sentence', () => {
    expect(loadFailureReason(new TypeError('x is undefined'))).toBe(
      'The answer could not be read.',
    );
  });

  it('names a lost connection', () => {
    expect(loadFailureReason(new HttpErrorResponse({ status: 0 }))).toBe(
      'No connection, or the server did not answer.',
    );
  });
});
