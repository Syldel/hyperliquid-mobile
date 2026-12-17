import { HttpErrorResponse, HttpHeaders, HttpResponse } from '@angular/common/http';
import { firstValueFrom, of, throwError, type Observable } from 'rxjs';
import { conditionalHeaders, conditionalList } from './conditional-list.util';

/**
 * Les réponses sont construites comme `HttpXhrBackend` les rend (`@angular/common` 21.2) : un
 * `200` en `HttpResponse`, un `304` en `HttpErrorResponse` au corps `null` — son corps vide, lu
 * comme du JSON, donne `null`.
 */
const TAG = 'W/"2d-1b2c3d"';

const ok = (body: unknown, etag: string | null = TAG): Observable<HttpResponse<string[]>> =>
  of(
    new HttpResponse({
      status: 200,
      statusText: 'OK',
      body: body as string[],
      headers: new HttpHeaders(etag === null ? {} : { ETag: etag }),
    }),
  );

const refused = (status: number, statusText: string): Observable<HttpResponse<string[]>> =>
  throwError(
    () =>
      new HttpErrorResponse({
        status,
        statusText,
        error: null,
        headers: new HttpHeaders({ ETag: TAG }),
      }),
  );

describe('conditionalHeaders', () => {
  it('asks for the list only if it changed, and for the whole list without an ETag', () => {
    expect(conditionalHeaders(TAG)).toEqual({ 'If-None-Match': TAG });
    expect(conditionalHeaders(null)).toEqual({});
  });
});

describe('conditionalList', () => {
  it('reads a list and its ETag', async () => {
    expect(await firstValueFrom(conditionalList(ok(['a', 'b']), null))).toEqual({
      kind: 'list',
      records: ['a', 'b'],
      etag: TAG,
    });
  });

  // L'en-tête que CORS n'expose pas se lit `null` : la liste reste bonne, seule la condition manque.
  it('reads a list without an ETag when the account gave none', async () => {
    expect(await firstValueFrom(conditionalList(ok([], null), TAG))).toEqual({
      kind: 'list',
      records: [],
      etag: null,
    });
  });

  it('reads a 304 as an unchanged list', async () => {
    expect(await firstValueFrom(conditionalList(refused(304, 'Not Modified'), TAG))).toEqual({
      kind: 'unchanged',
    });
  });

  // Il ne répond à aucune question : le prendre pour « rien n'a changé » mentirait.
  it('refuses a 304 to a read that sent no ETag', async () => {
    await expect(
      firstValueFrom(conditionalList(refused(304, 'Not Modified'), null)),
    ).rejects.toThrow('The account answered 304 to a read that sent no ETag.');
  });

  it('passes any other refusal as it came', async () => {
    const failure = await firstValueFrom(conditionalList(refused(401, 'Unauthorized'), TAG)).catch(
      (error: unknown) => error,
    );

    expect(failure).toBeInstanceOf(HttpErrorResponse);
    expect((failure as HttpErrorResponse).status).toBe(401);
  });

  it('refuses an answer that is not a list', async () => {
    await expect(firstValueFrom(conditionalList(ok({ items: [] }), null))).rejects.toThrow(
      'The account answered 200 without a list.',
    );
  });
});
