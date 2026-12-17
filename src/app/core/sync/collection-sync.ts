import { computed, signal } from '@angular/core';
import { firstValueFrom, type Observable } from 'rxjs';
import {
  applyConflict,
  applyDeleted,
  applyPull,
  applyWritten,
  resetForAnotherService,
  resolveMissing,
  type AccountRecord,
  type CollectionRules,
  type SyncFailure,
  type SyncPhase,
} from './sync-pass.util';
import { withSyncedAt, type SyncedCollection, type SyncedEntry } from './synced-collection.util';

/**
 * ============================================================================
 * 🔄 LE PASSAGE DE SYNCHRONISATION D'UNE COLLECTION
 *
 * Envoie au compte ce qui attend ici, et rapporte ici ce que le compte range.
 * Les règles, document par document, sont dans `sync-pass.util.ts` ; cette
 * classe ne fait que les enchaîner autour des trois routes d'une collection.
 *
 * Extraite de `StrategyLibrarySyncService` le 2026-12-15 (étape 2 de
 * `docs/watchlist/account-sync.md`) pour servir aussi les charts. **Quand** un
 * passage part reste à la collection, qui appelle `sync()` : après chaque
 * enregistrement pour une stratégie, à des moments clés pour un chart.
 *
 * **Un passage à la fois.** Un passage demandé pendant un autre est fait juste
 * après, une seule fois : deux passages simultanés enverraient deux fois la
 * même écriture, et le second prendrait un `409` contre le premier.
 *
 * **Rien ne se perd sur un échec.** Une écriture refusée pour le réseau, un
 * `401` ou un `500` reste en attente ; le passage s'arrête et le dit. Seul un
 * conflit (`409 STALE_VERSION`) change quelque chose ici, selon la règle de la
 * collection.
 *
 * Une classe et non un service : chaque collection construit la sienne, avec
 * ses routes et ses règles, dans le contexte d'injection de son propre service.
 * ============================================================================
 */

/** Le stockage d'une collection, par wallet. L'adresse est donnée, jamais lue : voir `update`. */
export interface CollectionStore<C> {
  /** Le wallet courant une fois la session restaurée ; `null` sans wallet. */
  walletAddress(): Promise<string | null>;
  /** La collection rangée pour `address`, relue après les écritures en cours. */
  read(address: string): Promise<C>;
  /**
   * Applique `change` à la collection rangée pour `address`, relue, puis l'écrit. Une
   * synchronisation commencée pour un wallet n'écrit jamais dans celui qu'on aurait choisi depuis.
   */
  update(address: string, change: (collection: C) => C): Promise<C>;
}

/** Les trois routes d'une collection sur le compte, toutes sous le jeton du wallet. */
export interface CollectionApi<D, R> {
  /** Tous les documents du compte, traces de suppression comprises. */
  list(): Observable<R[]>;
  /** Crée (`expectedVersion` 0) ou remplace un document ; une écriture sur une trace la fait revivre. */
  write(document: D, expectedVersion: number): Observable<R>;
  /** Marque le document supprimé ; la réponse est sa trace. */
  remove(id: string, expectedVersion: number): Observable<R>;
}

/** La première fois qu'un appareil rejoint le compte, propre à chaque collection. */
export interface CollectionJoin<C, R, P> {
  /** Ce que la jonction ferait, à montrer avant qu'elle n'envoie quoi que ce soit. */
  plan(collection: C, records: readonly R[]): P;
  /** Une jonction qui n'envoie rien se fait sans confirmation : elle ne fait qu'apporter le compte. */
  sendsNothing(plan: P): boolean;
  apply(collection: C, records: readonly R[], serviceUrl: string, now: number): C;
}

export interface CollectionSyncSetup<
  D,
  R extends AccountRecord,
  E extends SyncedEntry<D>,
  C extends SyncedCollection<E>,
  P,
> {
  /** Le préfixe des messages de la console, `[StrategyLibrarySync]` par exemple. */
  logPrefix: string;
  store: CollectionStore<C>;
  api: CollectionApi<D, R>;
  rules: CollectionRules<D, R, E>;
  join: CollectionJoin<C, R, P>;
  /**
   * Le contrôle du contrat, appliqué avant d'envoyer : ce qu'il refuse, en phrases. Le verdict du
   * compte fait foi, mais un refus certain n'a pas à faire l'aller-retour.
   */
  check(document: D): string[];
  failureOf(error: unknown): SyncFailure<R>;
  /** Le wallet de la session et sa validité. Des signaux, lus dans les `computed`. */
  currentAddress(): string | null;
  isLoggedIn(): boolean;
  /** Le service de comptes configuré, relu à chaque passage. */
  serviceUrl(): string;
}

interface WalletSyncState<D, P> {
  address: string;
  phase: SyncPhase<P>;
  /** Les documents que ni le contrôle du contrat ni le compte n'acceptent, avec la raison. */
  problems: ReadonlyMap<string, string>;
  /** Synchronisés autrefois, absents du compte sans trace : en attente d'une décision. */
  missing: readonly D[];
}

export class CollectionSync<
  D,
  R extends AccountRecord,
  E extends SyncedEntry<D>,
  C extends SyncedCollection<E>,
  P,
> {
  private readonly _state = signal<WalletSyncState<D, P> | null>(null);

  /** L'état du wallet courant ; celui d'un autre wallet ne s'affiche jamais. */
  private readonly current = computed(() => {
    const state = this._state();
    return state && state.address === this.setup.currentAddress() ? state : null;
  });

  readonly phase = computed<SyncPhase<P>>(() => this.current()?.phase ?? { kind: 'idle' });
  readonly problems = computed<ReadonlyMap<string, string>>(
    () => this.current()?.problems ?? new Map(),
  );
  readonly missing = computed<readonly D[]>(() => this.current()?.missing ?? []);

  private running: Promise<void> | null = null;
  private again = false;
  /** Le wallet dont l'utilisateur a confirmé la jonction ; consommé par le passage suivant. */
  private joinConfirmedFor: string | null = null;

  constructor(private readonly setup: CollectionSyncSetup<D, R, E, C, P>) {}

  /**
   * Un passage, ou le passage en cours suivi d'un autre. Ne lève jamais : un échec est un état
   * (`phase`), et ce qui attend reste en attente.
   */
  sync(): Promise<void> {
    if (this.running) {
      this.again = true;
      return this.running;
    }
    this.running = this.runUntilSettled().finally(() => {
      this.running = null;
    });
    return this.running;
  }

  /** L'utilisateur a vu le plan de jonction et l'accepte : le passage suivant l'applique. */
  async confirmJoin(): Promise<void> {
    this.joinConfirmedFor = this.setup.currentAddress();
    await this.sync();
  }

  /**
   * L'utilisateur a décidé des documents que le compte n'a plus : les retirer d'ici, ou les
   * renvoyer au compte.
   */
  async resolveMissing(choice: 'remove' | 'send-back'): Promise<void> {
    const state = this.current();
    if (!state || state.missing.length === 0) return;
    const { rules } = this.setup;
    const ids = state.missing.map((document) => rules.idOf(document));
    await this.setup.store.update(state.address, (collection) =>
      resolveMissing(collection, ids, choice, rules, Date.now()),
    );
    this.patch(state.address, { missing: [] });
    await this.sync();
  }

  private async runUntilSettled(): Promise<void> {
    do {
      this.again = false;
      await this.runOnce();
    } while (this.again);
  }

  private async runOnce(): Promise<void> {
    const { store, api, rules, join } = this.setup;
    const address = await store.walletAddress();
    if (!address || !this.setup.isLoggedIn()) return;

    this.patch(address, { phase: { kind: 'syncing' } });

    try {
      const serviceUrl = this.setup.serviceUrl();
      await store.update(address, (collection) =>
        collection.account !== null && collection.account.serviceUrl !== serviceUrl
          ? resetForAnotherService(collection, serviceUrl, rules, Date.now())
          : collection,
      );

      const records = await firstValueFrom(api.list());

      const pulled: { joinPlan: P | null; missing: D[] } = { joinPlan: null, missing: [] };
      await store.update(address, (collection) => {
        if (collection.account === null) {
          const plan = join.plan(collection, records);
          // Une jonction qui enverrait quelque chose attend que l'utilisateur ait vu son plan.
          if (!join.sendsNothing(plan) && this.joinConfirmedFor !== address) {
            pulled.joinPlan = plan;
            return collection;
          }
          return join.apply(collection, records, serviceUrl, Date.now());
        }
        const result = applyPull(collection, records, rules, Date.now());
        pulled.missing = result.missing;
        return result.collection;
      });
      if (pulled.joinPlan !== null) {
        this.patch(address, { phase: { kind: 'join-needed', plan: pulled.joinPlan } });
        return;
      }
      const missing = pulled.missing;
      if (this.joinConfirmedFor === address) this.joinConfirmedFor = null;

      const problems = new Map<string, string>();
      const stop = await this.push(address, problems);
      if (stop) {
        this.patch(address, { phase: stop, problems, missing });
        return;
      }

      // « Synchronisé à 14:03 » ne couvre ni un document refusé ni un conflit qui attend un choix :
      // l'un comme l'autre est resté ici.
      await store.update(address, (collection) =>
        problems.size === 0 && !collection.entries.some((entry) => rules.held?.(entry) === true)
          ? withSyncedAt(collection, Date.now())
          : collection,
      );
      this.patch(address, { phase: { kind: 'synced', at: Date.now() }, problems, missing });
    } catch (error) {
      const failure = this.setup.failureOf(error);
      if (failure.kind === 'unauthorized') {
        this.patch(address, { phase: { kind: 'signed-out' } });
        return;
      }
      console.error(`${this.setup.logPrefix} pass failed`, error);
      this.patch(address, {
        phase: {
          kind: 'failed',
          message: failure.kind === 'failed' ? failure.message : 'The account refused the list.',
        },
      });
    }
  }

  /**
   * Envoie, un document à la fois, ce qui attend. Rend la phase où s'arrêter si le compte ne
   * répond plus ou refuse le jeton, `null` sinon.
   *
   * **Chaque document est tenté une fois par passage** : une édition faite pendant son envoi le
   * laisse en attente, et repart au passage suivant, que ce geste a demandé. Une seconde fois après
   * un conflit, si la règle de la collection le laisse en attente sous la même identité — la fusion
   * d'un chart, renvoyée à la version du compte. Un second conflit dans le même passage (un
   * troisième appareil) le laisse au passage suivant : jamais de boucle. Une stratégie en conflit,
   * elle, laisse sa place à la version du compte, sans rien à envoyer, et sa copie part sous un
   * nouvel `id` : elle n'est jamais retentée.
   *
   * Ce que l'utilisateur doit trancher (`CollectionRules.held`) n'est pas envoyé : un chart en
   * conflit attend son choix.
   */
  private async push(address: string, problems: Map<string, string>): Promise<SyncPhase<P> | null> {
    const { store, api, rules } = this.setup;
    const tries = new Map<string, number>();
    const conflicted = new Set<string>();
    const mayTry = (id: string) => (tries.get(id) ?? 0) < (conflicted.has(id) ? 2 : 1);

    for (;;) {
      const collection = await store.read(address);
      const entry = collection.entries.find(
        (candidate) =>
          candidate.pending !== 'none' &&
          rules.held?.(candidate) !== true &&
          mayTry(rules.idOf(candidate.document)),
      );
      if (!entry) return null;
      const id = rules.idOf(entry.document);
      tries.set(id, (tries.get(id) ?? 0) + 1);

      if (entry.pending === 'write') {
        const issues = this.setup.check(entry.document);
        if (issues.length > 0) {
          problems.set(id, issues.join(' '));
          continue;
        }
      }

      try {
        if (entry.pending === 'write') {
          const record = await firstValueFrom(api.write(entry.document, entry.base));
          await store.update(address, (next) => applyWritten(next, entry.document, record, rules));
        } else {
          const trace = await firstValueFrom(api.remove(id, entry.base));
          await store.update(address, (next) => applyDeleted(next, id, trace, rules));
        }
      } catch (error) {
        const failure = this.setup.failureOf(error);
        switch (failure.kind) {
          case 'conflict':
            conflicted.add(id);
            await store.update(address, (next) =>
              applyConflict(next, id, failure.current, rules, Date.now()),
            );
            break;
          case 'rejected':
          case 'full':
            problems.set(id, failure.message);
            break;
          case 'unauthorized':
            return { kind: 'signed-out' };
          case 'failed':
            console.error(`${this.setup.logPrefix} send failed`, error);
            return { kind: 'failed', message: failure.message };
        }
      }
    }
  }

  private patch(address: string, change: Partial<Omit<WalletSyncState<D, P>, 'address'>>): void {
    this._state.update((state) => ({
      ...(state && state.address === address
        ? state
        : { address, phase: { kind: 'idle' as const }, problems: new Map(), missing: [] }),
      ...change,
    }));
  }
}
