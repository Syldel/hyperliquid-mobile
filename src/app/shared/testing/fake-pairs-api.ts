import { HttpErrorResponse } from '@angular/common/http';
import {
  checkPairCreate,
  checkPairWrite,
  storablePairOf,
  type ExchangeSwitchState,
  type PairConflict,
  type PairDocument,
  type PairNameTaken,
  type PairRecord,
  type PairRejection,
  type UnknownExchange,
} from '@syldel/trading-shared-types';
import { defer, Observable, of, throwError } from 'rxjs';
import type { PairsApiService } from '@services/pairs-api.service';

/**
 * ============================================================================
 * Un `PairsApiService` qui répond comme `nest-mongo-user` (étape 5a)
 *
 * Copié de `src/pairs/pairs.service.ts` et `pair-errors.ts` de ce dépôt, pas
 * inventé :
 *
 * - le corps est jugé par les contrôles du contrat partagé (`checkPairCreate`,
 *   `checkPairWrite`), les mêmes que le serveur : un `id` ou une `version`
 *   envoyés dans la paire sont refusés (`UNKNOWN_FIELD`) ici comme là-bas ;
 * - une écriture n'aboutit qu'à la version attendue, et sinon rend `409
 *   STALE_VERSION` avec la paire rangée, ou `null` si elle a été supprimée ;
 * - un nom déjà pris sur l'exchange rend `409 PAIR_NAME_TAKEN`, un exchange
 *   absent du compte `404 UNKNOWN_EXCHANGE` ;
 * - un remplacement retire les champs facultatifs absents du corps (`$unset`),
 *   incrémente la version et date `storedAt`.
 *
 * ⚠️ Ce qu'il ne fait pas : la borne de 100 paires, le refus d'un compte non
 * migré, la taille du document. Un spec qui en a besoin l'ajoute ici, depuis
 * le code du serveur.
 *
 * Comme `HttpClient`, rien ne part avant la souscription (`defer`), et un
 * refus est un `Observable` qui échoue, jamais une exception levée à l'appel.
 * ============================================================================
 */
export class FakePairsApi implements Pick<
  PairsApiService,
  'list' | 'create' | 'replace' | 'remove' | 'setExchangeEnabled'
> {
  /** Les paires que le compte range, dans l'ordre de création. */
  records: PairRecord[];

  /** Les écritures reçues, dans l'ordre, telles que le corps les portait. */
  readonly writes: { method: string; id?: string; body?: unknown }[] = [];

  /** Un échec à rendre à la prochaine requête, quelle qu'elle soit (réseau coupé, 500…). */
  private nextFailure: HttpErrorResponse | null = null;
  private answerLost = false;
  private clock = Date.parse('2026-12-01T12:00:00.000Z');
  private nextId = 1;

  constructor(
    records: PairRecord[] = [],
    /** Les exchanges du compte et leur interrupteur, comme dans `tradingSettings`. */
    readonly exchanges: Record<string, boolean> = { hyperliquid: true },
  ) {
    this.records = records.map((record) => structuredClone(record));
  }

  failNext(error: HttpErrorResponse): void {
    this.nextFailure = error;
  }

  /** La prochaine écriture passe, mais la connexion tombe avant sa réponse : l'app ne voit qu'une coupure. */
  loseNextAnswer(): void {
    this.answerLost = true;
  }

  /** Ce qu'un autre appareil fait : la paire change sur le compte, sans passer par l'écran. */
  changeElsewhere(id: string, patch: Partial<PairDocument>): PairRecord {
    const index = this.records.findIndex((record) => record.id === id);
    const changed = this.stamp(
      { ...this.records[index], ...patch },
      this.records[index].version + 1,
    );
    this.records[index] = changed;
    return structuredClone(changed);
  }

  deleteElsewhere(id: string): void {
    this.records = this.records.filter((record) => record.id !== id);
  }

  list(): Observable<PairRecord[]> {
    return this.answer(null, () => of(structuredClone(this.records)));
  }

  create(exchange: string, pair: PairDocument): Observable<PairRecord> {
    const body = { exchange, pair };
    return this.answer({ method: 'POST', body }, () => {
      const issues = checkPairCreate(body);
      if (issues.length > 0) return refusal(invalidPair(issues), 400);
      if (!(exchange in this.exchanges)) return refusal(unknownExchange(exchange), 404);
      const taken = this.records.find((r) => r.exchange === exchange && r.name === pair.name);
      if (taken) return refusal(nameTaken(taken), 409);

      const id = `pr_${(this.nextId++).toString(16).padStart(24, '0')}`;
      const created = this.stamp({ ...storablePairOf(pair), id, exchange }, 1, true);
      this.records.push(created);
      return of(structuredClone(created));
    });
  }

  replace(id: string, pair: PairDocument, expectedVersion: number): Observable<PairRecord> {
    const body = { pair, expectedVersion };
    return this.answer({ method: 'PUT', id, body }, () => {
      const issues = checkPairWrite(body);
      if (issues.length > 0) return refusal(invalidPair(issues), 400);
      const index = this.records.findIndex((r) => r.id === id && r.version === expectedVersion);
      if (index < 0) return refusal(staleVersion(this.find(id)), 409);
      const stored = this.records[index];
      const taken = this.records.find(
        (r) => r.id !== id && r.exchange === stored.exchange && r.name === pair.name,
      );
      if (taken) return refusal(nameTaken(taken), 409);

      // `$set` des champs du corps, `$unset` des facultatifs absents — provenance comprise
      // (contrat 0.43.0) : rien de l'ancienne version.
      const replaced = this.stamp(
        {
          ...storablePairOf(pair),
          id,
          exchange: stored.exchange,
          createdAt: stored.createdAt,
        },
        stored.version + 1,
      );
      this.records[index] = replaced;
      return of(structuredClone(replaced));
    });
  }

  remove(id: string, expectedVersion: number): Observable<void> {
    return this.answer({ method: 'DELETE', id, body: { expectedVersion } }, () => {
      const index = this.records.findIndex((r) => r.id === id && r.version === expectedVersion);
      if (index < 0) return refusal(staleVersion(this.find(id)), 409);
      this.records.splice(index, 1);
      return of(undefined);
    });
  }

  setExchangeEnabled(exchange: string, enabled: boolean): Observable<ExchangeSwitchState> {
    return this.answer({ method: 'PATCH', id: exchange, body: { enabled } }, () => {
      if (!(exchange in this.exchanges)) return refusal(unknownExchange(exchange), 404);
      this.exchanges[exchange] = enabled;
      return of({ exchange, enabled });
    });
  }

  private answer<T>(
    write: FakePairsApi['writes'][number] | null,
    reply: () => Observable<T>,
  ): Observable<T> {
    return defer(() => {
      if (write) this.writes.push(structuredClone(write));
      const failure = this.nextFailure;
      if (failure) {
        this.nextFailure = null;
        return throwError(() => failure);
      }
      const result = reply();
      if (!this.answerLost) return result;
      this.answerLost = false;
      return throwError(() => new HttpErrorResponse({ status: 0 }));
    });
  }

  private find(id: string): PairRecord | null {
    const record = this.records.find((r) => r.id === id);
    return record ? structuredClone(record) : null;
  }

  private stamp(
    record: Omit<PairRecord, 'version' | 'createdAt' | 'storedAt'> &
      Partial<Pick<PairRecord, 'createdAt'>>,
    version: number,
    created = false,
  ): PairRecord {
    const now = new Date((this.clock += 1000)).toISOString();
    return {
      ...record,
      version,
      createdAt: created || !record.createdAt ? now : record.createdAt,
      storedAt: now,
    };
  }
}

/** Le corps d'un `409 STALE_VERSION`, au mot près (`pair-errors.ts`). */
function staleVersion(current: PairRecord | null): PairConflict {
  return {
    code: 'STALE_VERSION',
    message:
      current === null
        ? 'The pair no longer exists on the account: it was deleted elsewhere.'
        : `The pair changed elsewhere: the account holds version ${current.version}.`,
    current,
  };
}

function nameTaken(current: PairRecord): PairNameTaken {
  return {
    code: 'PAIR_NAME_TAKEN',
    message: `${current.exchange} already has a pair named ${current.name}.`,
    current,
  };
}

function unknownExchange(exchange: string): UnknownExchange {
  return {
    code: 'UNKNOWN_EXCHANGE',
    message: `The account has no exchange "${exchange}".`,
    exchange,
  };
}

function invalidPair(issues: PairRejection['issues']): PairRejection {
  return {
    code: 'INVALID_PAIR',
    message: issues.map((issue) => issue.message).join(' '),
    issues,
  };
}

function refusal(body: unknown, status: number): Observable<never> {
  return throwError(
    () => new HttpErrorResponse({ status, statusText: 'Error', error: body, url: 'fake' }),
  );
}

/** Une paire rangée, avec un `id` et une version comme le compte les donne. */
export function pairRecord(
  pair: PairDocument,
  overrides: Partial<PairRecord> & { id: string },
): PairRecord {
  return {
    exchange: 'hyperliquid',
    version: 1,
    createdAt: '2026-12-01T10:00:00.000Z',
    storedAt: '2026-12-01T10:00:00.000Z',
    ...pair,
    ...overrides,
  };
}
