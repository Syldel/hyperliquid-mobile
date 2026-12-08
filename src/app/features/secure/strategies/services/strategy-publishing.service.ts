import { computed, effect, inject, Injectable, signal, untracked } from '@angular/core';
import { AuthService } from '@auth/auth.service';
import { AlertController, ToastController } from '@ionic/angular/standalone';
import { AccountProfileService } from '@services/account-profile.service';
import { BotService } from '@services/bot.service';
import { MarketplaceApiService } from '@services/marketplace-api.service';
import { hasPublishableDescription, type PublishedStrategy } from '@syldel/trading-shared-types';
import { firstValueFrom, timeout } from 'rxjs';
import {
  botObjection,
  changedSince,
  describeRefusal,
  listingOf,
  publishObstacle,
  publishQuestion,
  publishRefusalOf,
  unpublishQuestion,
  type PublishRefusal,
} from '../domain/publishing.util';
import { toExchangeStrategy, type StrategyDocument } from '../models/strategy-document.model';
import { StrategyLibrarySyncService } from './strategy-library-sync.service';
import { StrategyLibraryService } from './strategy-library.service';

/** Une lecture sans réponse ne retient pas l'utilisateur. Une écriture, elle, n'est jamais coupée. */
const READ_TIMEOUT_MS = 10_000;

/**
 * ============================================================================
 * 📣 PUBLIER ET DÉPUBLIER UNE STRATÉGIE (étape 5e2c)
 *
 * Deux écrans y mènent : le menu d'une stratégie, et l'onglet Marketplace —
 * seul chemin vers une fiche dont la stratégie a été supprimée.
 *
 * **On publie ce que l'utilisateur a vu, que le compte tient, et que le bot
 * accepte.** Dans l'ordre : une description, un passage de synchronisation, la
 * fiche actuelle, le verdict du bot, la question, la requête. Le bot injoignable
 * bloque, à la différence d'un enregistrement : rien ne presse, et ce qui part
 * est lu par d'autres. C'est un garde-fou de l'app ; le compte, lui, ne connaît
 * pas le catalogue et ne juge pas les règles.
 * ============================================================================
 */
@Injectable({ providedIn: 'root' })
export class StrategyPublishingService {
  private readonly api = inject(MarketplaceApiService);
  private readonly auth = inject(AuthService);
  private readonly account = inject(AccountProfileService);
  private readonly bot = inject(BotService);
  private readonly library = inject(StrategyLibraryService);
  private readonly sync = inject(StrategyLibrarySyncService);
  private readonly alertCtrl = inject(AlertController);
  private readonly toastCtrl = inject(ToastController);

  readonly canPublish = computed(() => this.account.can('strategy:publish'));
  readonly canUnpublish = computed(() => this.account.can('strategy:unpublish'));
  /** Les droits n'ont pas pu être lus : ne pas offrir « Publish » ne veut alors rien dire. */
  readonly rightsUnknown = this.account.failed;

  private readonly read = signal<{ address: string | null; listings: PublishedStrategy[] } | null>(
    null,
  );
  /**
   * La marketplace telle que lue pour ce wallet, vide avant. Elle ne sert qu'à **marquer** la
   * bibliothèque : publier et supprimer la relisent. Une lecture échouée garde la précédente, et
   * c'est la ligne de synchronisation qui dit que le compte ne répond pas — c'est le même service.
   */
  private readonly listings = computed(() => {
    const read = this.read();
    return read && read.address === this.auth.currentAddress() ? read.listings : [];
  });

  /** La stratégie ou la fiche dont une demande est en cours. Une à la fois. */
  readonly busy = signal<string | null>(null);

  constructor() {
    // Le droit arrive avec le profil, après l'ouverture de l'écran : un effet, faute d'événement.
    effect(() => {
      if (this.canPublish() || this.canUnpublish()) untracked(() => void this.refresh());
    });
  }

  /** À l'arrivée sur la page Strategies. Un compte qui ne publie pas n'a rien à marquer. */
  async refresh(): Promise<void> {
    this.account.retry();
    if (!this.canPublish() && !this.canUnpublish()) return;
    try {
      await this.readListings();
    } catch (error) {
      console.error('[StrategyPublishing] list failed', error);
    }
  }

  listingOf(strategyId: string): PublishedStrategy | undefined {
    return listingOf(strategyId, this.listings());
  }

  /** « Published as v2 », et si le document a changé depuis ; `null` s'il n'est pas publié. */
  markOf(strategyId: string): { version: number; changed: boolean } | null {
    const listing = this.listingOf(strategyId);
    const entry = this.library.entryOf(strategyId);
    return listing && entry
      ? { version: listing.version, changed: changedSince(entry, listing) }
      : null;
  }

  /** La version publiée de ce document, lue maintenant : `null` s'il ne l'est pas. Lève sans réponse. */
  async publishedVersion(strategyId: string): Promise<number | null> {
    return listingOf(strategyId, await this.readListings())?.version ?? null;
  }

  /** Rend `describe` si l'utilisateur veut d'abord écrire la description qui manque. */
  async publish(document: StrategyDocument): Promise<'done' | 'describe'> {
    if (!hasPublishableDescription(document)) {
      return (await this.ask(
        `Describe “${document.name}” first`,
        'A published strategy needs a description: what it does, for someone who has never seen it.',
        'Edit',
      ))
        ? 'describe'
        : 'done';
    }
    await this.exclusively(document.id, () => this.runPublish(document));
    return 'done';
  }

  /** Rend `true` si la marketplace a pu changer : l'écran qui la montre doit la relire. */
  async unpublish(listing: PublishedStrategy): Promise<boolean> {
    let changed = false;
    await this.exclusively(listing.publishedId, async () => {
      const { name, publishedId } = listing;
      if (!(await this.ask(`Unpublish “${name}”?`, unpublishQuestion(listing), 'Unpublish'))) {
        return;
      }
      changed = true;
      try {
        const { unpublishedAt, version } = await firstValueFrom(this.api.unpublish(publishedId));
        // Republiée au même instant : le compte rend l'état réel, pas celui qu'on attendait.
        await (unpublishedAt === null
          ? this.toast(`“${name}” was published again meanwhile, as v${version}.`, 'warning')
          : this.toast(`“${name}” is no longer in the marketplace.`, 'success'));
      } catch (error) {
        await this.explain(error, name, 'unpublished');
      }
      await this.refresh();
    });
    return changed;
  }

  private async runPublish(document: StrategyDocument): Promise<void> {
    const { id, name } = document;
    const refuse = (reason: string) =>
      this.toast(`“${name}” was not published: ${reason}`, 'warning');

    await this.sync.sync();
    const entry = this.library.entryOf(id);
    const obstacle = publishObstacle(document, entry);
    if (!entry || obstacle) return refuse(obstacle ?? 'it is not in your library.');

    let replaced: PublishedStrategy | undefined;
    try {
      replaced = listingOf(id, await this.readListings());
    } catch (error) {
      // Rien n'a été demandé : aucun doute à laisser sur ce qui aurait été publié.
      const refusal = publishRefusalOf(error);
      return this.explainRefusal(
        refusal.kind === 'failed' ? { ...refusal, unsure: false } : refusal,
        name,
        'published',
      );
    }
    if (replaced && !changedSince(entry, replaced)) {
      return this.toast(`“${name}” is already published as it is, v${replaced.version}.`, 'medium');
    }

    const objection = await this.askBot(entry.document);
    if (objection) return refuse(objection);

    const question = publishQuestion(entry.document, replaced, this.account.profile()?.username);
    if (!(await this.ask(`Publish “${name}”?`, question, 'Publish'))) return;

    try {
      const published = await firstValueFrom(
        this.api.publish({ strategyId: id, version: entry.base }),
      );
      await this.toast(`“${name}” is published as v${published.version}.`, 'success');
    } catch (error) {
      await this.explain(error, name, 'published');
    }
    await this.refresh();
  }

  private async askBot(document: StrategyDocument): Promise<string | null> {
    try {
      return botObjection(
        await firstValueFrom(
          this.bot.validateStrategy(toExchangeStrategy(document)).pipe(timeout(READ_TIMEOUT_MS)),
        ),
      );
    } catch {
      return 'the bot could not be reached to check its rules.';
    }
  }

  private async readListings(): Promise<PublishedStrategy[]> {
    const address = this.auth.currentAddress();
    const listings = await firstValueFrom(this.api.list().pipe(timeout(READ_TIMEOUT_MS)));
    this.read.set({ address, listings });
    return listings;
  }

  private async explain(
    error: unknown,
    name: string,
    action: 'published' | 'unpublished',
  ): Promise<void> {
    console.error(`[StrategyPublishing] not ${action}`, error);
    const refusal = publishRefusalOf(error);
    if (refusal.kind === 'forbidden') this.account.reload();
    if (refusal.kind === 'stale') void this.sync.sync();
    await this.explainRefusal(refusal, name, action);
  }

  private explainRefusal(
    refusal: PublishRefusal,
    name: string,
    action: 'published' | 'unpublished',
  ): Promise<void> {
    return this.toast(describeRefusal(refusal, name, action), 'danger');
  }

  private async exclusively(key: string, run: () => Promise<void>): Promise<void> {
    if (this.busy() !== null) return;
    this.busy.set(key);
    try {
      await run();
    } finally {
      this.busy.set(null);
    }
  }

  private async ask(header: string, message: string, confirm: string): Promise<boolean> {
    const alert = await this.alertCtrl.create({
      header,
      message,
      cssClass: 'alert--lines',
      buttons: [
        { text: 'Cancel', role: 'cancel' },
        { text: confirm, role: 'confirm' },
      ],
    });
    await alert.present();
    return (await alert.onDidDismiss()).role === 'confirm';
  }

  private async toast(message: string, color: string): Promise<void> {
    const toast = await this.toastCtrl.create({ message, color, duration: 5000 });
    await toast.present();
  }
}
