import { UnauthorizedException } from '@nestjs/common';
import { AuthenticationService } from './authentication.service';
import { AuthenticationRepository } from './authentication.repository';
import { AuthUtils } from './auth.util';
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
        startSession: async () => ({ token: 'refresh' }),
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
      startSession: jest.fn(),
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
      ...status,
    });

    beforeEach(() => {
      jest.resetAllMocks();
      sign.mockResolvedValue('jwt');
      repository.startSession.mockResolvedValue({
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
      expect(repository.startSession).not.toHaveBeenCalled();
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

  describe('refresh', () => {
    const decode = jest.fn();
    const sign = jest.fn();
    const repository = {
      getRefreshToken: jest.fn(),
      getUserRolesAndPermissions: jest.fn(),
      rotateRefreshToken: jest.fn(),
      revokeSession: jest.fn(),
    };
    const service = new AuthenticationService(
      {} as AuthUtils,
      { decode, sign } as unknown as TokenService,
      repository as unknown as AuthenticationRepository,
    );
    const refresh = (): Promise<unknown> =>
      service.refresh({
        cookies: { access_token: 'old-jwt', refresh_token: 'old' },
      });
    const stored = (status: object = {}): object => ({
      id: 3n,
      sessionId: 2n,
      session: { user: { id: 1n, accountId: 10n, tokenVersion: 5, ...status } },
    });

    beforeEach(() => {
      jest.resetAllMocks();
      decode.mockResolvedValue({
        payload: {
          id: 1,
          account: 99,
          roles: ['Account Owner'],
          permissions: [{ r: 'user', p: ['D'] }],
        },
      });
      sign.mockResolvedValue('new-jwt');
      repository.getRefreshToken.mockResolvedValue(stored());
      repository.getUserRolesAndPermissions.mockResolvedValue({
        roles: ['Reader'],
        permissions: [{ resource: 'user', privilege: 'R' }],
      });
      repository.rotateRefreshToken.mockResolvedValue({
        outcome: 'rotated',
        token: 'new',
      });
    });

    it('returns a new pair, with claims from the database', async () => {
      await expect(refresh()).resolves.toEqual({
        access_token: 'new-jwt',
        refresh_token: 'new',
      });

      expect(sign).toHaveBeenCalledWith(
        {
          id: 1,
          account: 10,
          roles: ['Reader'],
          permissions: [{ r: 'user', p: ['R'] }],
          version: 5,
        },
        TokenPurpose.ACCESS,
      );
    });

    it('rejects a token whose session a logout deleted during the read', async () => {
      repository.getRefreshToken.mockResolvedValue({
        id: 3n,
        sessionId: 2n,
        session: null,
      });

      await expect(refresh()).rejects.toThrow(UnauthorizedException);
      expect(repository.rotateRefreshToken).not.toHaveBeenCalled();
    });

    it.each([
      ['reused', 1],
      ['ended', 0],
    ])(
      'rejects a token whose rotation answers %s',
      async (outcome, revocations) => {
        repository.rotateRefreshToken.mockResolvedValue({ outcome });

        await expect(refresh()).rejects.toThrow(UnauthorizedException);
        expect(repository.revokeSession).toHaveBeenCalledTimes(revocations);
      },
    );

    it.each([
      ['blocked', { isBlocked: true }],
      ['deleted', { isDeleted: true }],
    ])('ends the session of a %s user', async (_name, status) => {
      repository.getRefreshToken.mockResolvedValue(stored(status));

      await expect(refresh()).rejects.toThrow(UnauthorizedException);

      expect(repository.revokeSession).toHaveBeenCalledWith(1n, 2n);
      expect(repository.rotateRefreshToken).not.toHaveBeenCalled();
      expect(sign).not.toHaveBeenCalled();
    });

    it('rejects an unverified user only when verification is required', async () => {
      const { emails } = service['configurations'];
      emails.verificationIsRequired = true;
      try {
        repository.getRefreshToken.mockResolvedValue(
          stored({ isVerified: false }),
        );
        await expect(refresh()).rejects.toThrow(UnauthorizedException);

        repository.getRefreshToken.mockResolvedValue(
          stored({ isVerified: true }),
        );
        await expect(refresh()).resolves.toBeDefined();
      } finally {
        emails.verificationIsRequired = false;
      }
    });
  });
});
