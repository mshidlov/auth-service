import { UnauthorizedException } from '@nestjs/common';
import { AuthenticationService } from './authentication.service';
import { AuthenticationRepository } from './authentication.repository';
import { AuthUtils } from './auth.util';
import { PrismaService } from '../data-access';
import { SsoPayloadDto } from './entities';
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
          tokenVersion: 3,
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
        version: 3,
      },
      TokenPurpose.ACCESS,
    );
  });

  describe('SSO login of an existing user', () => {
    const profile = {
      id: 'google-id',
      email: 'user@gmail.test',
      username: 'user@gmail.test',
      firstName: 'First',
      lastName: 'Last',
      verified: true,
    };
    // The user's refresh_token row, null when there is none
    let row: { token: string } | null;
    const service = new AuthenticationService(
      {} as AuthUtils,
      { sign: async () => 'jwt' } as unknown as TokenService,
      new AuthenticationRepository({
        user: {
          findFirst: async () => ({
            id: 1n,
            accountId: 10n,
            refreshToken: row,
          }),
          findUnique: async () => ({ userRole: [] }),
        },
        refresh_token: {
          upsert: async ({ create }: { create: { token: string } }) =>
            (row ??= { token: create.token }),
        },
      } as unknown as PrismaService),
    );

    it('reuses the existing refresh token', async () => {
      row = { token: 'existing' };

      const { refresh_token } = await service.sso('GOOGLE', profile);

      expect(refresh_token).toBe('existing');
    });

    it('creates a refresh token after logout deleted it', async () => {
      row = null;

      const { refresh_token } = await service.sso('GOOGLE', profile);

      expect(refresh_token).toMatch(/^[0-9a-f]{64}$/);
      expect(row).toEqual({ token: refresh_token });
    });
  });

  describe('sso', () => {
    const profile = {
      id: 'google-id',
      email: 'user@gmail.test',
      verified: true,
    } as SsoPayloadDto;
    const sign = jest.fn();
    const repository = {
      getUserByProviderId: jest.fn(),
      getUserRolesAndPermissions: jest.fn(),
      getOrCreateUserRefreshToken: jest.fn(),
      isVerifiedEmailTaken: jest.fn(),
      createSsoUserAccount: jest.fn(),
    };
    const service = new AuthenticationService(
      {} as AuthUtils,
      { sign } as unknown as TokenService,
      repository as unknown as AuthenticationRepository,
    );
    const existingUser = (status: object) => ({
      id: 1n,
      accountId: 10n,
      isBlocked: false,
      isDeleted: false,
      refreshToken: { token: 'refresh' },
      ...status,
    });

    beforeEach(() => {
      jest.resetAllMocks();
      sign.mockResolvedValue('jwt');
      repository.getOrCreateUserRefreshToken.mockResolvedValue({
        token: 'refresh',
      });
      repository.getUserRolesAndPermissions.mockResolvedValue({
        roles: [],
        permissions: [],
      });
    });

    it.each([
      ['blocked', { isBlocked: true }],
      ['deleted', { isDeleted: true }],
    ])('rejects a %s user', async (_name, status) => {
      repository.getUserByProviderId.mockResolvedValue(existingUser(status));

      await expect(service.sso('GOOGLE', profile)).rejects.toThrow(
        UnauthorizedException,
      );

      expect(sign).not.toHaveBeenCalled();
      expect(repository.getOrCreateUserRefreshToken).not.toHaveBeenCalled();
      expect(repository.isVerifiedEmailTaken).not.toHaveBeenCalled();
      expect(repository.createSsoUserAccount).not.toHaveBeenCalled();
    });

    it('logs in a user who is neither blocked nor deleted', async () => {
      repository.getUserByProviderId.mockResolvedValue(existingUser({}));

      await expect(service.sso('GOOGLE', profile)).resolves.toMatchObject({
        access_token: 'jwt',
        refresh_token: 'refresh',
        user: { id: 1 },
      });
    });
  });
});
