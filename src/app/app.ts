import { Component, effect, inject, untracked, ChangeDetectionStrategy } from '@angular/core';
import { RouterOutlet } from '@angular/router';
import { AuthService } from '@auth/auth.service';
import { Platform } from '@ionic/angular';
import { AppLifecycleService } from '@services/app-lifecycle.service';
import { ConfigService } from '@services/config.service';
import { PreferencesService } from '@services/preferences.service';
import { ThemeService } from '@services/theme.service';
import { StrategyLibrarySyncService } from './features/secure/strategies/services/strategy-library-sync.service';
import { WatchlistSyncService } from './features/secure/watchlist/services/watchlist-sync.service';

@Component({
  selector: 'app-root',
  imports: [RouterOutlet],
  template: '<router-outlet></router-outlet>',
  changeDetection: ChangeDetectionStrategy.OnPush,
  standalone: true,
})
export class AppComponent {
  private readonly platform = inject(Platform);
  private readonly themeService = inject(ThemeService);
  private readonly configService = inject(ConfigService);
  private readonly preferencesService = inject(PreferencesService);
  private readonly authService = inject(AuthService);
  private readonly lifecycleService = inject(AppLifecycleService);
  /**
   * Créé au démarrage, et pas à la première visite de la page Strategies : une stratégie
   * enregistrée depuis la watchlist, ou un jeton obtenu ailleurs, doivent partir sans attendre
   * qu'on ouvre la bibliothèque (étape 5c).
   */
  private readonly strategyLibrarySync = inject(StrategyLibrarySyncService);
  /**
   * Même raison pour les charts (étape 5d) : une session qui arrive, ou le retour au premier plan,
   * relisent le compte sans attendre qu'on ouvre la watchlist.
   */
  private readonly watchlistSync = inject(WatchlistSyncService);

  constructor() {
    effect(() => {
      if (this.lifecycleService.isActive()) {
        untracked(() => this.authService.resyncExpiry());
      }
    });

    this.platform.ready().then(() => this.initializeApp());
  }

  private async initializeApp(): Promise<void> {
    try {
      await this.themeService.initialize();
      await this.configService.loadConfig();
      await this.preferencesService.loadPreferences();
    } catch (error) {
      console.error('[AppComponent] initializeApp failed', error);
    }
  }
}
