import { signal, type Provider } from '@angular/core';
import {
  emptyWalletLibrary,
  liveDocuments,
  withLocalWrite,
  type LibraryEntry,
  type WalletLibrary,
} from '../../features/secure/strategies/domain/library-state.util';
import type { LibrarySyncPhase } from '../../features/secure/strategies/domain/library-sync.util';
import {
  emptyBlock,
  STRATEGY_DOCUMENT_SCHEMA_VERSION,
  type StrategyBlock,
  type StrategyDocument,
} from '../../features/secure/strategies/models/strategy-document.model';
import { StrategyLibrarySyncService } from '../../features/secure/strategies/services/strategy-library-sync.service';
import { StrategyLibraryService } from '../../features/secure/strategies/services/strategy-library.service';

/**
 * ============================================================================
 * La bibliothèque et sa synchronisation, pour les écrans qui s'en servent sans
 * être testés sur elles : Bot Strategies, la modale de paire (étape 5c2).
 *
 * Copiée du vrai service, pas inventée : une création range une écriture en
 * attente sur la version 0 du compte, par la même fonction (`withLocalWrite`) ;
 * seul un passage de synchronisation la range sur le compte. Ce que fait un
 * passage, le test le décide (`onSync`) — par défaut rien, comme un compte qui
 * n'a pas répondu —, et `phase` dit ce que le dernier a donné, comme
 * `StrategyLibrarySyncService.phase`.
 * ============================================================================
 */
export class FakeLibrary {
  readonly state = signal<WalletLibrary>(emptyWalletLibrary());
  readonly phase = signal<LibrarySyncPhase>({ kind: 'idle' });
  readonly problems = signal<ReadonlyMap<string, string>>(new Map());

  /** Ce que fait un passage de synchronisation. */
  onSync: (library: FakeLibrary) => void = () => {};
  /** Les passages demandés. */
  syncs = 0;

  private nextId = 0;

  /** Range `document` comme le compte l'a pris : la version `base`, plus rien en attente. */
  stored(document: StrategyDocument, base: number): this {
    this.state.update((library) => ({
      ...library,
      entries: [
        ...library.entries.filter((entry) => entry.document.id !== document.id),
        { document, base, pending: 'none' },
      ],
    }));
    return this;
  }

  /**
   * Un passage qui aboutit : chaque écriture en attente est rangée à la version suivante, comme le
   * compte répond à un `PUT` accepté, et la phase passe à `synced`.
   */
  static storesEverything(library: FakeLibrary): void {
    library.state.update((current) => ({
      ...current,
      entries: current.entries.map(
        (entry): LibraryEntry =>
          entry.pending === 'write' ? { ...entry, base: entry.base + 1, pending: 'none' } : entry,
      ),
    }));
    library.phase.set({ kind: 'synced', at: Date.now() });
  }

  get providers(): Provider[] {
    const state = this.state;
    const entryOf = (id: string) =>
      state().entries.find((entry) => entry.document.id === id && entry.pending !== 'delete');
    return [
      {
        provide: StrategyLibraryService,
        useValue: {
          library: state.asReadonly(),
          documents: () => liveDocuments(state()),
          load: async () => liveDocuments(state()),
          getById: (id: string) => entryOf(id)?.document,
          entryOf,
          create: async (name: string, block: StrategyBlock = emptyBlock()) => {
            const now = Date.now();
            const document: StrategyDocument = {
              id: `st_fake_${++this.nextId}`,
              name: name.trim(),
              block,
              createdAt: now,
              updatedAt: now,
              schemaVersion: STRATEGY_DOCUMENT_SCHEMA_VERSION,
            };
            state.update((library) => withLocalWrite(library, document));
            return document;
          },
        },
      },
      {
        provide: StrategyLibrarySyncService,
        useValue: {
          phase: this.phase.asReadonly(),
          problems: this.problems.asReadonly(),
          missing: () => [],
          sync: async () => {
            this.syncs++;
            this.onSync(this);
          },
        },
      },
    ];
  }
}
