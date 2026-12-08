import { TestBed } from '@angular/core/testing';
import { AuthService } from '@auth/auth.service';
import { HyperliquidMarketService } from '@services/hyperliquid-market.service';
import { StorageService } from '@storage/storage.service';
import { of, throwError, type Observable } from 'rxjs';
import { DexSelectorComponent } from './dex-selector.component';

describe('DexSelectorComponent — the dex list cannot be read', () => {
  it('says so and loads it again on a tap, instead of a skeleton that never ends', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    let answer: Observable<unknown> = throwError(() => new Error('offline'));
    TestBed.configureTestingModule({
      providers: [
        { provide: HyperliquidMarketService, useValue: { getPerpDexs: () => answer } },
        { provide: StorageService, useValue: { get: async () => ({ '0xaaa': ['xyz'] }) } },
        { provide: AuthService, useValue: { currentAddress: () => '0xaaa' } },
      ],
    });
    const fixture = TestBed.createComponent(DexSelectorComponent);
    const selections: string[][] = [];
    fixture.componentInstance.selectionChanged.subscribe((names) => selections.push(names));
    await fixture.whenStable();
    const html = fixture.nativeElement as HTMLElement;
    expect(html.textContent).toContain('Dex list not loaded');
    // Les dex retenus viennent du stockage : la page lit quand même les bons.
    expect(selections).toEqual([['xyz']]);

    answer = of([null, { name: 'xyz', fullName: 'XYZ' }]);
    html.querySelector<HTMLElement>('ion-item')!.click();
    await fixture.whenStable();
    expect(html.textContent).not.toContain('not loaded');
    expect(html.textContent).toContain('XYZ');
    vi.restoreAllMocks();
  });
});
