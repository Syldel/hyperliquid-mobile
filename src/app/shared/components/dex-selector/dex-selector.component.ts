import {
  Component,
  inject,
  input,
  OnInit,
  output,
  signal,
  ChangeDetectionStrategy,
} from '@angular/core';
import { AuthService } from '@auth/auth.service';
import {
  IonItem,
  IonLabel,
  IonSelect,
  IonSelectOption,
  IonSkeletonText,
} from '@ionic/angular/standalone';
import { HyperliquidMarketService } from '@services/hyperliquid-market.service';
import { StorageService } from '@storage/storage.service';
import { HLPerpDex } from '@syldel/hl-shared-types';
import { finalize } from 'rxjs';

const DEFAULT_DEX_NAME = 'default';

type DexSelectionStorage = Record<string, string[]>;

@Component({
  selector: 'app-dex-selector',
  standalone: true,
  imports: [IonItem, IonLabel, IonSelect, IonSelectOption, IonSkeletonText],
  templateUrl: './dex-selector.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  styleUrl: './dex-selector.component.scss',
})
export class DexSelectorComponent implements OnInit {
  private readonly hlMarket = inject(HyperliquidMarketService);
  private readonly storage = inject(StorageService);
  private readonly auth = inject(AuthService);

  availableDexs = signal<HLPerpDex[]>([]);
  selectedDexNames = signal<string[]>([DEFAULT_DEX_NAME]);
  isLoading = signal(true);
  /**
   * La liste n'a pas pu être lue. Sans erreur gérée, le squelette restait pour toujours, même la
   * connexion revenue (vu le 2026-12-08) : la page lisait bien les dex retenus, sans dire lesquels.
   */
  failed = signal(false);

  labelStacked = input<boolean>(false);
  forcedDex = input<string | null>(null);

  selectionChanged = output<string[]>();

  private readonly STORAGE_KEY = 'selected_dexs';

  async ngOnInit() {
    this.loadDexs();
    await this.restoreSelection();
  }

  loadDexs(): void {
    this.isLoading.set(true);
    this.failed.set(false);
    this.hlMarket
      .getPerpDexs()
      .pipe(finalize(() => this.isLoading.set(false)))
      .subscribe({
        next: (response) =>
          this.availableDexs.set(response.filter((d): d is HLPerpDex => d !== null)),
        error: (error: unknown) => {
          console.error('[DexSelector] dex list unreadable', error);
          this.failed.set(true);
        },
      });
  }

  private async restoreSelection() {
    const address = this.auth.currentAddress();
    const forced = this.forcedDex();

    // forcedDex prioritaire : on l'émet sans toucher au storage
    if (forced !== null) {
      const selection = forced === '' ? [DEFAULT_DEX_NAME] : [forced];
      this.selectedDexNames.set(selection);
      this.selectionChanged.emit(this.toApiDexNames(selection));
      return;
    }

    if (!address) return;

    try {
      const all = (await this.storage.get<DexSelectionStorage>(this.STORAGE_KEY)) ?? {};
      const saved = all[address];

      if (saved?.length) {
        this.selectedDexNames.set(saved);
        this.selectionChanged.emit(this.toApiDexNames(saved));
        return;
      }

      const defaultValue = [DEFAULT_DEX_NAME];
      this.selectedDexNames.set(defaultValue);
      this.selectionChanged.emit(this.toApiDexNames(defaultValue));
    } catch {
      await this.storage.remove(this.STORAGE_KEY);

      const defaultValue = [DEFAULT_DEX_NAME];
      this.selectedDexNames.set(defaultValue);
      this.selectionChanged.emit(this.toApiDexNames(defaultValue));
    }
  }

  async onDexChange(event: CustomEvent) {
    const address = this.auth.currentAddress();
    if (!address) return;

    const updated: string[] = event.detail.value ?? [DEFAULT_DEX_NAME];
    this.selectedDexNames.set(updated);

    // On ne touche au storage que si pas de forcedDex
    if (this.forcedDex() === null) {
      const all = (await this.storage.get<DexSelectionStorage>(this.STORAGE_KEY)) ?? {};
      all[address] = updated;
      await this.storage.set(this.STORAGE_KEY, all);
    }

    this.selectionChanged.emit(this.toApiDexNames(updated));
  }

  private toApiDexNames(names: string[]): string[] {
    return names.map((n) => (n === DEFAULT_DEX_NAME ? '' : n));
  }
}
