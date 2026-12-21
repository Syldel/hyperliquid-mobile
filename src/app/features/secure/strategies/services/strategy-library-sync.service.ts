import { effect, inject, Injectable, untracked } from '@angular/core';
import { AuthService } from '@auth/auth.service';
import { ConfigService } from '@services/config.service';
import { StrategyLibraryApiService } from '@services/strategy-library-api.service';
import { checkStrategyLibraryDocument } from '@syldel/trading-shared-types';
import { CollectionSync } from '@sync/collection-sync';
import {
  applyJoin,
  joinSendsNothing,
  libraryFailureOf,
  planJoin,
  strategyRules,
} from '../domain/library-sync.util';
import { generateStrategyId, StrategyLibraryService } from './strategy-library.service';

/**
 * ============================================================================
 * 🔄 STRATEGY LIBRARY SYNC (étape 5c)
 *
 * Envoie au compte ce qui attend ici, et rapporte ici ce que le compte range.
 * Le passage lui-même est commun aux collections synchronisées depuis le
 * 2026-12-15 (`CollectionSync`, `core/sync/`) ; ce service lui donne les
 * routes et les règles des stratégies (`strategyRules`), et décide **quand** il
 * part.
 *
 * **Quand.** Jamais sur un minuteur : après chaque geste sur la bibliothèque
 * (`localChanges$`), quand un jeton arrive (connexion, wallet changé, session
 * restaurée), à l'ouverture de la page Strategies et sur demande. Sans jeton,
 * rien ne part : le jeton ne vit qu'une heure, et « non synchronisé » est
 * l'état courant (décidé le 2026-11-27).
 * ============================================================================
 */
@Injectable({ providedIn: 'root' })
export class StrategyLibrarySyncService {
  private readonly library = inject(StrategyLibraryService);
  private readonly auth = inject(AuthService);
  private readonly config = inject(ConfigService);

  private readonly engine = new CollectionSync({
    logPrefix: '[StrategyLibrarySync]',
    store: this.library,
    api: inject(StrategyLibraryApiService),
    rules: strategyRules(generateStrategyId),
    join: {
      plan: planJoin,
      // Une stratégie demande avant d'envoyer quoi que ce soit : le plan montre d'abord ce qui part.
      asksNothing: joinSendsNothing,
      apply: (library, records, serviceUrl, now) =>
        applyJoin(library, records, serviceUrl, generateStrategyId, now),
    },
    check: (document) => checkStrategyLibraryDocument(document).map((issue) => issue.message),
    failureOf: libraryFailureOf,
    currentAddress: () => this.auth.currentAddress(),
    isLoggedIn: () => this.auth.isLoggedIn(),
    serviceUrl: () => this.config.userServiceUrl,
  });

  readonly phase = this.engine.phase;
  /** Les documents que ni le contrôle du contrat ni le compte n'acceptent, avec la raison. */
  readonly problems = this.engine.problems;
  /** Synchronisés autrefois, absents du compte sans trace : en attente d'une décision. */
  readonly missing = this.engine.missing;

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
    return this.engine.sync();
  }

  /** L'utilisateur a vu le plan de jonction et l'accepte : le passage suivant l'applique. */
  confirmJoin(): Promise<void> {
    return this.engine.confirmJoin();
  }

  /**
   * L'utilisateur a décidé des documents que le compte n'a plus : les retirer d'ici, ou les
   * renvoyer au compte.
   */
  resolveMissing(choice: 'remove' | 'send-back'): Promise<void> {
    return this.engine.resolveMissing(choice);
  }
}
