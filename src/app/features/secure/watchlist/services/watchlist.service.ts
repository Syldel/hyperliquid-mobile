import { computed, inject, Injectable, signal } from '@angular/core';
import { AuthService } from '@auth/auth.service';
import { StorageService } from '@storage/storage.service';
import { CandleInterval } from '@syldel/hl-shared-types';
import { withJournalRead } from '@sync/synced-collection.util';
import { filter, firstValueFrom, Subject } from 'rxjs';
import { migrateLegacyWatchlistStrategies } from '../../strategies/domain/legacy-strategy-migration.util';
import { StrategyLibraryService } from '../../strategies/services/strategy-library.service';
import type { WatchlistItem, WatchlistItemV0 } from '../models/watchlist-item.model';
import type { ChartSide } from '../utils/chart-merge.util';
import { resolveChartConflict } from '../utils/chart-sync.util';
import {
  liveItems,
  readWalletWatchlist,
  withLocalAdd,
  withLocalChange,
  withLocalRemoval,
  type WalletWatchlist,
  type WatchlistItemChanges,
} from '../utils/watchlist-store.util';

/**
 * Rangé tel quel, par wallet : le format 2 (`WalletWatchlist`), ou la liste nue du format 1, qui y
 * dort jusqu'à la prochaine écriture — voir `readWalletWatchlist`.
 */
type WatchlistStorage = Record<string, unknown>;

/**
 * ============================================================================
 * 📋 WATCHLIST
 * Les charts de la watchlist, par wallet, sur l'appareil.
 *
 * Depuis le 2026-12-15 (étape 1 de `docs/watchlist/account-sync.md`), chaque
 * chart est un document versionné identifié par sa paire, rangé avec ce qu'il
 * faut envoyer au compte. Les règles sont dans `watchlist-store.util.ts` ; ce
 * service ne fait que les appliquer à ce qu'il relit du stockage, et ne touche
 * jamais le réseau : il est aussi le stockage de la synchronisation
 * (`WatchlistSyncService`, étape 5d), par `readWallet` et `updateWallet`, dans
 * la même file que les gestes.
 * ============================================================================
 */
@Injectable({ providedIn: 'root' })
export class WatchlistService {
  private readonly storage = inject(StorageService);
  private readonly auth = inject(AuthService);
  private readonly library = inject(StrategyLibraryService);

  /** La watchlist du wallet courant, telle que le stockage l'a prise. */
  private readonly _state = signal<{ address: string; watchlist: WalletWatchlist } | null>(null);

  /**
   * La watchlist rangée du wallet courant, avec ce qui attend le compte et le journal : ce que
   * l'écran dit de la synchronisation (étape 5e). `null` tant qu'elle n'est pas lue.
   */
  readonly watchlist = computed(() => this._state()?.watchlist ?? null);

  /** Les charts à montrer : une suppression qui attend le compte n'en fait plus partie. */
  readonly items = computed(() => {
    const state = this._state();
    return state ? liveItems(state.watchlist) : [];
  });

  private readonly STORAGE_KEY = 'watchlist_items';

  /**
   * Un geste a changé un chart : le wallet et la paire. La synchronisation décide de ce qui part,
   * et quand — un geste fait dans un chart ouvert attend sa sortie.
   */
  readonly localChanges$ = new Subject<{ address: string; coin: string }>();

  /**
   * Les accès au stockage, un à la fois, chacun relisant ce que le précédent a rangé.
   *
   * Sans elle, deux gestes rapprochés partaient de la même liste en mémoire, et le second écrasait
   * le premier : un changement d'intervalle suivi d'une bascule d'indicateur rétablissait l'ancien
   * intervalle. C'est devenu possible le 2026-12-15, quand l'intervalle choisi dans le chart a
   * commencé d'être enregistré. Même file que `StrategyLibraryService`.
   */
  private queue: Promise<unknown> = Promise.resolve();

  /**
   * Adresse du wallet une fois la session restaurée.
   *
   * `currentAddress()` vaut `null` dans deux situations qui n'ont rien à voir :
   * la restauration n'a pas encore eu lieu, ou personne n'est connecté. Les
   * confondre faisait répondre « aucune paire » pendant le battement qui suit
   * une reprise de session. Même raisonnement, et même correctif, que
   * `StrategyLibraryService` — les deux partagent ce patron de stockage.
   */
  async walletAddress(): Promise<string | null> {
    await firstValueFrom(this.auth.ready$.pipe(filter(Boolean)));
    return this.auth.currentAddress();
  }

  /**
   * Relit la watchlist du wallet courant.
   *
   * @throws si elle est rangée dans une forme que ce build ne sait pas lire, plus récente comprise :
   * l'écran le dit, au lieu de montrer une liste vide qu'on prendrait pour la vraie.
   */
  async load(): Promise<WatchlistItem[]> {
    const address = await this.walletAddress();

    // Pas de wallet : pas de watchlist à montrer, et surtout pas celle du
    // wallet précédent.
    if (!address) {
      this._state.set(null);
      return [];
    }

    const watchlist = await this.enqueue(() => this.readOrRecover(address));
    if (this.auth.currentAddress() === address) this._state.set({ address, watchlist });
    return liveItems(watchlist);
  }

  async add(coin: string, interval: CandleInterval = '1h'): Promise<void> {
    const normalized = coin.trim();
    await this.change(normalized, (watchlist) =>
      withLocalAdd(watchlist, normalized, interval, Date.now()),
    );
  }

  async remove(coin: string): Promise<void> {
    await this.change(coin, (watchlist) => withLocalRemoval(watchlist, coin));
  }

  /**
   * Applique un geste à un chart. @throws sur un chart venu d'un build plus récent, que ce build ne
   * réécrit pas (`isNewerThanThisBuild`).
   */
  async update(coin: string, changes: WatchlistItemChanges): Promise<void> {
    await this.change(coin, (watchlist) => withLocalChange(watchlist, coin, changes, Date.now()));
  }

  /**
   * L'utilisateur tranche le conflit d'un chart : ses valeurs d'ici, ou celles du compte. C'est un
   * geste comme un autre, écrit sur l'appareil, sans réseau : il se fait hors ligne, et le chart
   * retenu jusque-là part au prochain envoi — à sa sortie s'il est ouvert.
   */
  async resolveConflict(coin: string, keep: ChartSide): Promise<void> {
    await this.change(coin, (watchlist) => resolveChartConflict(watchlist, coin, keep, Date.now()));
  }

  getByCoin(coin: string): WatchlistItem | undefined {
    return this.items().find((item) => item.coin === coin);
  }

  /** Le journal a été ouvert : ce qu'il contient a été vu. Ce n'est pas un geste. */
  async markJournalRead(): Promise<void> {
    const address = await this.walletAddress();
    if (!address) return;
    await this.updateWallet(address, (watchlist) => withJournalRead(watchlist, Date.now()));
  }

  /** La watchlist rangée pour `address`, relue après les écritures en cours. */
  readWallet(address: string): Promise<WalletWatchlist> {
    return this.enqueue(async () => readWalletWatchlist((await this.readAll())[address]));
  }

  /**
   * Applique `change` à la watchlist rangée pour `address` — relue, jamais prise en mémoire — puis
   * l'écrit, dans la même file que les gestes. Ce n'est pas un geste : rien ne part de
   * `localChanges$`. L'adresse est donnée, pas lue : une synchronisation commencée pour un wallet
   * n'écrit jamais dans celui qu'on aurait choisi entre-temps.
   */
  updateWallet(
    address: string,
    change: (watchlist: WalletWatchlist) => WalletWatchlist,
  ): Promise<WalletWatchlist> {
    return this.enqueue(async () => {
      const all = await this.readAll();
      const current = readWalletWatchlist(all[address]);
      const next = change(current);
      if (next === current) return current;
      all[address] = next;
      await this.storage.set(this.STORAGE_KEY, all);
      if (this.auth.currentAddress() === address) this._state.set({ address, watchlist: next });
      return next;
    });
  }

  /**
   * Ce qui est rangé pour `address`, dans la forme courante.
   *
   * Reprise ponctuelle des charts qui portaient encore une copie complète de leur stratégie (avant
   * la bibliothèque). Sans effet une fois faite. Les documents récupérés sont écrits AVANT la
   * watchlist reprise : une référence ne doit jamais pointer, même brièvement, sur une stratégie
   * absente de la bibliothèque.
   */
  private async readOrRecover(address: string): Promise<WalletWatchlist> {
    const all = await this.readAll();
    const stored = all[address];
    if (!Array.isArray(stored)) return readWalletWatchlist(stored);

    const migration = migrateLegacyWatchlistStrategies(stored as WatchlistItemV0[]);
    if (!migration.changed) return readWalletWatchlist(stored);

    await this.library.load();
    await this.library.importMissing(migration.recovered);
    const watchlist = readWalletWatchlist(migration.items);
    all[address] = watchlist;
    await this.storage.set(this.STORAGE_KEY, all);
    return watchlist;
  }

  /**
   * Un geste sur la watchlist du wallet courant, appliqué à ce qui est rangé — relu, jamais pris en
   * mémoire —, ou **lève**.
   *
   * Sortir en silence faute de wallet laissait `add` rendre la main comme si la paire avait été
   * ajoutée : la page annonçait alors « BTC added to watchlist » sur une écriture qui n'avait pas eu
   * lieu. La watchlist porte les stratégies attachées à chaque chart : la perdre sans un mot, c'est
   * rouvrir l'app devant un chart qu'on croyait configuré.
   *
   * L'écran ne l'apprend qu'**après** l'écriture : c'est cette liste que le chart relit pour savoir
   * ce qui lui est attaché. Un geste qui ne change rien n'écrit rien.
   */
  private async change(
    coin: string,
    edit: (watchlist: WalletWatchlist) => WalletWatchlist,
  ): Promise<void> {
    const address = await this.walletAddress();
    if (!address) {
      throw new Error('No wallet selected: the watchlist has nowhere to write.');
    }

    const changed = await this.enqueue(async () => {
      const all = await this.readAll();
      const current = readWalletWatchlist(all[address]);
      const next = edit(current);
      if (next !== current) {
        all[address] = next;
        await this.storage.set(this.STORAGE_KEY, all);
      }
      if (this.auth.currentAddress() === address) this._state.set({ address, watchlist: next });
      return next !== current;
    });
    if (changed) this.localChanges$.next({ address, coin });
  }

  private async readAll(): Promise<WatchlistStorage> {
    return (await this.storage.get<WatchlistStorage>(this.STORAGE_KEY)) ?? {};
  }

  private enqueue<T>(task: () => Promise<T>): Promise<T> {
    const run = this.queue.then(task);
    // Un échec est rendu à son appelant ; il n'empêche pas la suite de la file.
    this.queue = run.catch(() => undefined);
    return run;
  }
}
