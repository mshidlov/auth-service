import { AuthenticationService } from './authentication.service';
import { AuthenticationRepository } from './authentication.repository';
import { AuthUtils } from './auth.util';
import { TokenPurpose } from './token-purpose';
import { TokenService } from './token.service';

describe('AuthenticationService', () => {
  it('puts the database privileges into the access token', async () => {
    const sign = jest.fn().mockResolvedValue('jwt');
    const service = new AuthenticationService(
      {
        isPasswordCorrect: async () => true,
        needsRehash: () => false,
      } as unknown as AuthUtils,
      { sign } as unknown as TokenService,
      {
        getUserByUsername: async () => ({
          id: 1n,
          accountId: 10n,
          password: {},
        }),
        getOrCreateUserRefreshToken: async () => ({ token: 'refresh' }),
        getUserRolesAndPermissions: async () => ({
          roles: ['Account Owner'],
          permissions: [
            { resource: 'user', privilege: 'R' },
            { resource: 'user', privilege: 'U' },
            { resource: 'role', privilege: 'D' },
          ],
        }),
      } as unknown as AuthenticationRepository,
    );

    await service.login({ username: 'user', password: 'password' });

    expect(sign).toHaveBeenCalledWith(
      {
        id: 1,
        account: 10,
        roles: ['Account Owner'],
        permissions: [
          { r: 'user', p: ['R', 'U'] },
          { r: 'role', p: ['D'] },
        ],
      },
      TokenPurpose.ACCESS,
    );
  });
});
