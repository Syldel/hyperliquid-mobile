import { ApplicationRef, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { AuthService } from '@auth/auth.service';
import type { AccountProfile } from '@syldel/trading-shared-types';
import { of, throwError, type Observable } from 'rxjs';
import { AccountProfileService } from './account-profile.service';
import { UserService } from './user.service';

/** Quand le compte se lit : `agent-status.service.spec.ts`. Ici, ses droits et un échec de lecture. */
describe('AccountProfileService', () => {
  let getMe: ReturnType<typeof vi.fn<() => Observable<AccountProfile>>>;
  let isLoggedIn: ReturnType<typeof signal<boolean>>;
  let service: AccountProfileService;
  const publisher = { permissions: ['strategy:publish'] } as unknown as AccountProfile;

  beforeEach(() => {
    getMe = vi.fn(() => of(publisher));
    isLoggedIn = signal(true);
    TestBed.configureTestingModule({
      providers: [
        { provide: AuthService, useValue: { isLoggedIn, currentAddress: signal('0xaaa') } },
        { provide: UserService, useValue: { getMe } },
      ],
    });
    service = TestBed.inject(AccountProfileService);
  });

  const settle = async () => {
    service.profile();
    await TestBed.inject(ApplicationRef).whenStable();
  };

  it('gives the rights the account has, and no other', async () => {
    expect(service.can('strategy:publish')).toBe(false);
    await settle();
    expect(service.can('strategy:publish')).toBe(true);
    expect(service.can('strategy:unpublish')).toBe(false);
  });

  it('gives no right once signed out', async () => {
    await settle();
    isLoggedIn.set(false);
    await settle();
    expect(service.can('strategy:publish')).toBe(false);
    expect(service.failed()).toBe(false);
  });

  it('says the account could not be read, gives no right, and reads it again on request', async () => {
    getMe.mockReturnValueOnce(throwError(() => new Error('down')));
    await settle();
    expect(service.failed()).toBe(true);
    expect(service.can('strategy:publish')).toBe(false);

    service.retry();
    await settle();
    expect(service.failed()).toBe(false);
    expect(service.can('strategy:publish')).toBe(true);
  });

  it('does not read again an account that was read', async () => {
    await settle();
    service.retry();
    await settle();
    expect(getMe).toHaveBeenCalledTimes(1);
  });
});
