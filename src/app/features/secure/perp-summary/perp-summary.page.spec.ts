import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { AuthService } from '@auth/auth.service';
import { AppLifecycleService } from '@services/app-lifecycle.service';
import { HyperliquidInfoService } from '@services/hyperliquid-info.service';
import { HyperliquidMarketService } from '@services/hyperliquid-market.service';
import { UserService } from '@services/user.service';
import { StorageService } from '@storage/storage.service';
import { of, throwError, type Observable } from 'rxjs';
import { PerpSummaryPage } from './perp-summary.page';

/**
 * Un retour au premier plan relit au plus une fois par minute : 22 de poids par dex coché, sur l'IP que le
 * gateway partage avec le bot. La page est rendue avec son vrai layout, parce que c'est lui qui rechargeait
 * de toute façon (vu le 2026-12-08) : la limite, testée seule, aurait paru tenir.
 */
describe('PerpSummaryPage — coming back to the app', () => {
  const emptyDex = { assetPositions: [] };
  let reads: number;
  let answer: () => Observable<unknown>;
  let comeBack: () => Promise<void>;
  let reload: () => Promise<void>;

  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    reads = 0;
    answer = () => of(emptyDex);
    const foregroundCount = signal(0);
    const getClearinghouseState = () => {
      reads++;
      return answer();
    };
    TestBed.configureTestingModule({
      providers: [
        { provide: AppLifecycleService, useValue: { foregroundCount } },
        { provide: HyperliquidInfoService, useValue: { getClearinghouseState } },
        { provide: HyperliquidMarketService, useValue: { getPerpDexs: () => of([]) } },
        { provide: StorageService, useValue: { get: async () => null } },
        { provide: UserService, useValue: { getMe: () => of({}) } },
        {
          provide: AuthService,
          useValue: { currentAddress: () => '0xaaa', isLoggedIn: () => true },
        },
        { provide: Router, useValue: {} },
      ],
    });
    const fixture = TestBed.createComponent(PerpSummaryPage);
    await fixture.whenStable();
    expect(reads).toBe(1);
    reload = async () => {
      fixture.componentInstance.reload();
      await fixture.whenStable();
    };
    comeBack = async () => {
      foregroundCount.update((count) => count + 1);
      await fixture.whenStable();
    };
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('does not read again within a minute, and does after', async () => {
    vi.advanceTimersByTime(50_000);
    await comeBack();
    await comeBack();
    expect(reads).toBe(1);

    vi.advanceTimersByTime(10_000);
    await comeBack();
    expect(reads).toBe(2);
  });

  // La relecture qui suit un ordre, par exemple : l'écran montre un échec, il n'attend pas la minute.
  it('reads again at once when the last read failed', async () => {
    answer = () => throwError(() => new Error('offline'));
    await reload();
    answer = () => of(emptyDex);
    await comeBack();
    expect(reads).toBe(3);

    await comeBack();
    expect(reads).toBe(3);
  });
});
