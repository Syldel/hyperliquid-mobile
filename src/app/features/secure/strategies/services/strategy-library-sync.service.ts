import { computed, effect, inject, Injectable, signal, untracked } from '@angular/core';
import { AuthService } from '@auth/auth.service';
import { ConfigService } from '@services/config.service';
import { StrategyLibraryApiService } from '@services/strategy-library-api.service';
import { checkStrategyLibraryDocument } from '@syldel/trading-shared-types';
import { firstValueFrom } from 'rxjs';
import {
  applyConflict,
  applyDeleted,
  applyJoin,
  applyPull,
  applyWritten,
  joinSendsNothing,
  libraryFailureOf,
  planJoin,
  resetForAnotherService,
  resolveMissing,
  withSyncedAt,
  type JoinPlan,
  type LibrarySyncPhase,
} from '../domain/library-sync.util';
import type { StrategyDocument } from '../models/strategy-document.model';
import { generateStrategyId, StrategyLibraryService } from './strategy-library.service';

interface WalletSyncState {
  address: string;
  phase: LibrarySyncPhase;
  /** Les documents que ni le contrôle du contrat ni le compte n'acceptent, avec la raison. */
  problems: ReadonlyMap<string, string>;
  /** Synchronisés autrefois, absents du compte sans trace : en attente d'une décision. */
  missing: readonly StrategyDocument[];
}

/**
 * ============================================================================
 * 🔄 STRATEGY LIBRARY SYNC (étape 5c)
 *
 * Envoie au compte ce qui attend ici, et rapporte ici ce que le compte range.
 * Les règles, document par document, sont dans `library-sync.util.ts` ; ce
 * service ne fait que les enchaîner autour des trois routes.
 *
 * **Quand.** Jamais sur un minuteur : après chaque geste sur la bibliothèque
 * (`localChanges$`), quand un jeton arrive (connexion, wallet changé, session
 * restaurée), à l'ouverture de la page Strategies et sur demande. Sans jeton,
 * rien ne part : le jeton ne vit qu'une heure, et « non synchronisé » est
 * l'état courant (décidé le 2026-11-27).
 *
 * **Un passage à la fois.** Un passage demandé pendant un autre est fait juste
 * après, une seule fois : deux passages simultanés enverraient deux fois la
 * même écriture, et le second prendrait un `409` contre le premier.
 *
 * **Rien ne se perd sur un échec.** Une écriture refusée pour le réseau, un
 * `401` ou un `500` reste en attente ; le passage s'arrête et le dit. Seul un
 * conflit (`409 STALE_VERSION`) change quelque chose ici, selon la règle de
 * `applyConflict`.
 * ============================================================================
 */
@Injectable({ providedIn: 'root' })
export class StrategyLibrarySyncService {
  private readonly library = inject(StrategyLibraryService);
  private readonly api = inject(StrategyLibraryApiService);
  private readonly auth = inject(AuthService);
  private readonly config = inject(ConfigService);

  private readonly _state = signal<WalletSyncState | null>(null);

  /** L'état du wallet courant ; celui d'un autre wallet ne s'affiche jamais. */
  private readonly current = computed(() => {
    const state = this._state();
    return state && state.address === this.auth.currentAddress() ? state : null;
  });

  readonly phase = computed<LibrarySyncPhase>(() => this.current()?.phase ?? { kind: 'idle' });
  readonly problems = computed<ReadonlyMap<string, string>>(
    () => this.current()?.problems ?? new Map(),
  );
  readonly missing = computed(() => this.current()?.missing ?? []);

  private running: Promise<void> | null = null;
  private again = false;
  /** Le wallet dont l'utilisateur a confirmé la jonction ; consommé par le passage suivant. */
  private joinConfirmedFor: string | null = null;

  constructor() {
    this.library.localChanges$.subscribe(() => void this.sync());

    // Un jeton qui arrive — connexion, session restaurée, wallet changé — est l'occasion
    // d'envoyer ce qui attend. Un effet, faute d'événement à écouter : `AuthService` n'expose que
    // des signaux.
    effect(() => {
      const address = this.auth.currentAddress();
      const loggedIn = this.auth.isLoggedIn();
      if (address && loggedIn) untracked(() => void this.sync());
    });
  }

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
    this.joinConfirmedFor = this.auth.currentAddress();
    await this.sync();
  }

  /**
   * L'utilisateur a décidé des documents que le compte n'a plus : les retirer d'ici, ou les
   * renvoyer au compte.
   */
  async resolveMissing(choice: 'remove' | 'send-back'): Promise<void> {
    const state = this.current();
    if (!state || state.missing.length === 0) return;
    const ids = state.missing.map((document) => document.id);
    await this.library.update(state.address, (library) =>
      resolveMissing(library, ids, choice, Date.now()),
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
    const address = await this.library.walletAddress();
    if (!address || !this.auth.isLoggedIn()) return;

    this.patch(address, { phase: { kind: 'syncing' } });

    try {
      const serviceUrl = this.config.userServiceUrl;
      await this.library.update(address, (library) =>
        library.account !== null && library.account.serviceUrl !== serviceUrl
          ? resetForAnotherService(library, serviceUrl, Date.now())
          : library,
      );

      const records = await firstValueFrom(this.api.list());

      const pulled: { joinPlan: JoinPlan | null; missing: StrategyDocument[] } = {
        joinPlan: null,
        missing: [],
      };
      await this.library.update(address, (library) => {
        if (library.account === null) {
          const plan = planJoin(library, records);
          // Une jonction qui enverrait quelque chose attend que l'utilisateur ait vu son plan.
          if (!joinSendsNothing(plan) && this.joinConfirmedFor !== address) {
            pulled.joinPlan = plan;
            return library;
          }
          return applyJoin(library, records, serviceUrl, generateStrategyId, Date.now());
        }
        const result = applyPull(library, records, generateStrategyId, Date.now());
        pulled.missing = result.missing;
        return result.library;
      });
      if (pulled.joinPlan) {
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

      await this.library.update(address, (library) =>
        problems.size === 0 ? withSyncedAt(library, Date.now()) : library,
      );
      this.patch(address, { phase: { kind: 'synced', at: Date.now() }, problems, missing });
    } catch (error) {
      const failure = libraryFailureOf(error);
      if (failure.kind === 'unauthorized') {
        this.patch(address, { phase: { kind: 'signed-out' } });
        return;
      }
      console.error('[StrategyLibrarySync] pass failed', error);
      this.patch(address, {
        phase: {
          kind: 'failed',
          message: failure.kind === 'failed' ? failure.message : 'The account refused the list.',
        },
      });
    }
  }

  /**
   * Envoie, un document à la fois, ce qui attend. Chaque document n'est tenté qu'une fois par
   * passage : une édition faite pendant son envoi le laisse en attente, et repart au passage
   * suivant, que ce geste a demandé.
   *
   * Rend la phase où s'arrêter si le compte ne répond plus ou refuse le jeton, `null` sinon.
   */
  private async push(
    address: string,
    problems: Map<string, string>,
  ): Promise<LibrarySyncPhase | null> {
    const attempted = new Set<string>();

    for (;;) {
      const library = await this.library.read(address);
      const entry = library.entries.find(
        (candidate) => candidate.pending !== 'none' && !attempted.has(candidate.document.id),
      );
      if (!entry) return null;
      const id = entry.document.id;
      attempted.add(id);

      if (entry.pending === 'write') {
        // Le contrôle du compte, appliqué avant d'envoyer : son verdict fait foi, mais un refus
        // certain n'a pas à faire l'aller-retour.
        const issues = checkStrategyLibraryDocument(entry.document);
        if (issues.length > 0) {
          problems.set(id, issues.map((issue) => issue.message).join(' '));
          continue;
        }
      }

      try {
        if (entry.pending === 'write') {
          const record = await firstValueFrom(this.api.write(entry.document, entry.base));
          await this.library.update(address, (next) => applyWritten(next, entry.document, record));
        } else {
          const trace = await firstValueFrom(this.api.remove(id, entry.base));
          await this.library.update(address, (next) => applyDeleted(next, id, trace));
        }
      } catch (error) {
        const failure = libraryFailureOf(error);
        switch (failure.kind) {
          case 'conflict':
            await this.library.update(address, (next) =>
              applyConflict(next, id, failure.current, generateStrategyId, Date.now()),
            );
            break;
          case 'rejected':
          case 'full':
            problems.set(id, failure.message);
            break;
          case 'unauthorized':
            return { kind: 'signed-out' };
          case 'failed':
            console.error('[StrategyLibrarySync] send failed', error);
            return { kind: 'failed', message: failure.message };
        }
      }
    }
  }

  private patch(address: string, change: Partial<Omit<WalletSyncState, 'address'>>): void {
    this._state.update((state) => ({
      ...(state && state.address === address
        ? state
        : { address, phase: { kind: 'idle' }, problems: new Map(), missing: [] }),
      ...change,
    }));
  }
}
