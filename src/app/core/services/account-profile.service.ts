import { computed, inject, Injectable, resource } from '@angular/core';
import { AuthService } from '@auth/auth.service';
import type { AccountPermission } from '@syldel/trading-shared-types';
import { hasPermission } from '@utils/account-permissions.util';
import { firstValueFrom } from 'rxjs';
import { UserService } from './user.service';

/**
 * Ce que `/auth/me` dit du compte connecté et qui ne bouge presque jamais : son agent
 * (`AgentStatusService`) et ses droits. Une seule lecture pour les deux.
 *
 * **Quand c'est lu** : à chaque fois qu'un wallet devient connecté — une connexion, la restauration
 * de session au démarrage, un changement de wallet. Pas au retour au premier plan (décidé avec
 * l'utilisateur le 2026-11-05) : l'agent ne change que par `set-agent-key`, les droits que par
 * `set:roles`. Après l'un des deux, la nouvelle valeur arrive au prochain démarrage ou à la
 * prochaine connexion.
 *
 * ⚠️ Pas pour les **paires**, que `/auth/me` rend aussi : les écrans qui les lisent les relisent à
 * chaque fois, une paire changeant d'un geste.
 */
@Injectable({ providedIn: 'root' })
export class AccountProfileService {
  private readonly auth = inject(AuthService);
  private readonly userService = inject(UserService);

  /** Lecture seule : un `resource()` ne porte jamais d'écriture (voir docs/angular.md). */
  private readonly me = resource({
    // `undefined` tant qu'aucun wallet n'est connecté : le resource reste au
    // repos, et rien ne part sans jeton.
    params: computed(() =>
      this.auth.isLoggedIn() ? (this.auth.currentAddress() ?? undefined) : undefined,
    ),
    loader: () => firstValueFrom(this.userService.getMe()),
  });

  /** Le compte n'a pas pu être lu : ni son agent ni ses droits ne sont connus. */
  readonly failed = computed(() => this.me.status() === 'error');

  /** `undefined` : pas de wallet connecté, pas encore lu, ou illisible (`failed`). */
  readonly profile = computed(() =>
    // `value()` lève quand le resource est en erreur : ne le lire qu'après.
    this.failed() ? undefined : this.me.value(),
  );

  /** Dit quel geste offrir, jamais ce que le serveur acceptera : la route relit le droit. */
  can(permission: AccountPermission): boolean {
    return hasPermission(this.profile(), permission);
  }

  /** Le compte vient de refuser un droit que l'app croyait avoir : ce qu'on sait de lui a vieilli. */
  reload(): void {
    this.me.reload();
  }

  /** Retente une lecture échouée. Sans effet sinon : rien ne se relit à chaque écran ouvert. */
  retry(): void {
    if (this.failed()) this.me.reload();
  }
}
