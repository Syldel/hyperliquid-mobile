import { computed, inject, Injectable } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { AuthService } from '@auth/auth.service';
import { agentExpiryStatus, AgentExpiryStatus } from '@utils/agent-expiry.util';
import { interval } from 'rxjs';
import { AccountProfileService } from './account-profile.service';
import { AppLifecycleService } from './app-lifecycle.service';

/**
 * L'agent (API wallet Hyperliquid) du wallet connecté et son expiration.
 *
 * **Quand c'est lu** : avec le compte, quand un wallet devient connecté — voir
 * `AccountProfileService`.
 *
 * **Ce qui se recalcule sans réseau** : les jours restants et le palier de
 * couleur, chaque minute et au retour au premier plan, depuis la date déjà
 * lue — une app restée ouverte en arrière-plan passe au rouge le bon jour.
 */
@Injectable({ providedIn: 'root' })
export class AgentStatusService {
  private readonly auth = inject(AuthService);
  private readonly account = inject(AccountProfileService);
  private readonly lifecycle = inject(AppLifecycleService);

  private readonly minuteTick = toSignal(interval(60_000));

  /**
   * L'état affiché. `loading` hors connexion aussi : sans wallet connecté il
   * n'y a rien à affirmer, et les vues qui signent demandent de toute façon
   * de se connecter.
   */
  readonly status = computed<AgentExpiryStatus>(() => {
    this.minuteTick();
    this.lifecycle.foregroundCount();
    if (!this.auth.isLoggedIn()) return { kind: 'loading' };

    const user = this.account.profile();
    const agent = user === undefined ? undefined : (user.agent ?? null);
    return agentExpiryStatus(agent, this.account.failed(), Date.now());
  });
}
