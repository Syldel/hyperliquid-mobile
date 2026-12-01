import type { AccountProfile } from '@syldel/trading-shared-types';
import { hasPermission } from './account-permissions.util';

/** Les droits du compte tels que `/auth/me` les rend : refusés par défaut. */
describe('hasPermission', () => {
  const profile = (permissions: unknown) =>
    ({ permissions }) as Pick<AccountProfile, 'permissions'>;

  it('grants a permission the account holds', () => {
    expect(hasPermission(profile(['strategy:publish']), 'strategy:publish')).toBe(true);
  });

  it('refuses a permission the account does not hold', () => {
    expect(hasPermission(profile(['strategy:unpublish']), 'strategy:publish')).toBe(false);
  });

  it.each([null, undefined])('refuses everything without a profile (%s)', (none) => {
    expect(hasPermission(none, 'strategy:publish')).toBe(false);
  });

  // Un service plus ancien que l'étape 5d ne rend pas le champ : il n'accorde rien.
  it('refuses everything when the account service sends no permissions', () => {
    expect(hasPermission({} as Pick<AccountProfile, 'permissions'>, 'strategy:publish')).toBe(
      false,
    );
  });

  // Une chaîne n'est pas une liste : `includes` y chercherait une sous-chaîne.
  it('refuses permissions sent as a string', () => {
    expect(hasPermission(profile('strategy:publish strategy:unpublish'), 'strategy:publish')).toBe(
      false,
    );
  });

  it('ignores a permission this build does not know, next to the ones it asks for', () => {
    const newer = profile(['strategy:feature', 'strategy:publish']);

    expect(hasPermission(newer, 'strategy:publish')).toBe(true);
    expect(hasPermission(newer, 'strategy:unpublish')).toBe(false);
  });
});
