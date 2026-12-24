import { PrismaService } from '../data-access';
import { AuthUtils } from './auth.util';
import { AuthenticationRepository } from './authentication.repository';
import { AuthenticationService } from './authentication.service';
import {
  hashRefreshToken,
  REFRESH_TOKEN_LIFETIME_MS,
  REFRESH_TOKEN_REUSE_GRACE_MS,
} from './refresh-token';
import { TokenPurpose } from './token-purpose';
import { TokenService } from './token.service';

describe('AuthenticationRepository', () => {
  describe('startSession after a password login', () => {
    const connection = {
      $queryRaw: jest.fn(),
      password: { findFirst: jest.fn() },
      refresh_session: {
        create: jest.fn(),
        findMany: jest.fn().mockResolvedValue([]),
      },
    };
    const repository = new AuthenticationRepository({
      ...connection,
      $transaction: (run: (it: typeof connection) => unknown) =>
        run(connection),
    } as unknown as PrismaService);

    beforeEach(() => connection.refresh_session.create.mockClear());

    it('starts one while the password is still the current one', async () => {
      connection.password.findFirst.mockResolvedValue({ id: 3n });
      const session = await repository.startSession(1n, 3n);
      expect(session.token).toEqual(expect.any(String));
      expect(connection.password.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({ where: { id: 3n, userId: 1n } }),
      );
    });

    it('starts none when the password was replaced', async () => {
      connection.password.findFirst.mockResolvedValue(null);
      await expect(repository.startSession(1n, 3n)).resolves.toBeNull();
      expect(connection.refresh_session.create).not.toHaveBeenCalled();
    });
  });

  describe('permissions of a new account owner', () => {
    const rows = [
      { id: 1n, resource: 'user', privilege: 'R', grantedToOwners: true },
      { id: 2n, resource: 'admin', privilege: 'D', grantedToOwners: false },
    ];

    const setup = () => {
      const createUserRole = jest.fn().mockResolvedValue({
        role: { name: 'Account Owner' },
      });
      const sign = jest.fn().mockResolvedValue('jwt');
      const transaction = {
        user: {
          create: jest.fn().mockResolvedValue({
            id: 7n,
            accountId: 10n,
            account: { name: null },
          }),
        },
        permission: {
          findMany: (args?: { where?: Partial<(typeof rows)[number]> }) =>
            Promise.resolve(
              rows.filter((row) =>
                Object.entries(args?.where ?? {}).every(
                  ([key, value]) => row[key as keyof typeof row] === value,
                ),
              ),
            ),
        },
        user_email: { findFirst: () => Promise.resolve(null) },
        user_role: { create: createUserRole },
        refresh_session: { create: jest.fn() },
      };
      const service = new AuthenticationService(
        {
          hashPassword: () => Promise.resolve({ salt: 's', hash: 'h' }),
        } as unknown as AuthUtils,
        { sign } as unknown as TokenService,
        new AuthenticationRepository({
          user: {
            findUnique: () => Promise.resolve(null),
            findFirst: () => Promise.resolve(null),
          },
          user_email: { findFirst: () => Promise.resolve(null) },
          $transaction: (run: (prisma: unknown) => unknown) => run(transaction),
        } as unknown as PrismaService),
      );
      return { service, createUserRole, sign };
    };

    it.each<[string, (service: AuthenticationService) => Promise<unknown>]>([
      ['password', (service) => service.signup('password', 'user')],
      [
        'Google',
        (service) =>
          service.sso('GOOGLE', {
            id: 'google-id',
            email: 'user@gmail.test',
            username: 'user@gmail.test',
            firstName: 'First',
            lastName: 'Last',
            verified: true,
          }),
      ],
    ])(
      '%s signup grants only the permissions marked for owners',
      async (_name, signup) => {
        const { service, createUserRole, sign } = setup();

        await signup(service);

        expect(createUserRole).toHaveBeenCalledWith(
          expect.objectContaining({
            data: expect.objectContaining({
              role: {
                create: expect.objectContaining({
                  rolePermissions: {
                    create: [{ permission: { connect: { id: 1n } } }],
                  },
                }) as unknown,
              },
            }) as unknown,
          }),
        );
        expect(sign).toHaveBeenCalledWith(
          expect.objectContaining({ permissions: [{ r: 'user', p: ['R'] }] }),
          TokenPurpose.ACCESS,
        );
      },
    );
  });

  describe('sessions', () => {
    const NOW = new Date('2026-12-24T12:00:00.000Z');
    const expiresAt = new Date(NOW.getTime() + REFRESH_TOKEN_LIFETIME_MS);
    const refresh_session = {
      create: jest.fn(),
      updateMany: jest.fn(),
      findMany: jest.fn(),
      deleteMany: jest.fn(),
    };
    const user = { updateMany: jest.fn() };
    const refresh_token = {
      findUnique: jest.fn(),
      update: jest.fn(),
      create: jest.fn(),
      deleteMany: jest.fn(),
    };
    const client = { user, refresh_session, refresh_token };
    const repository = new AuthenticationRepository({
      ...client,
      $transaction: (run: (prisma: unknown) => unknown) => run(client),
    } as unknown as PrismaService);
    const usedAgo = (ms: number): Date => new Date(NOW.getTime() - ms);
    const rotate = (): Promise<unknown> =>
      repository.rotateRefreshToken({ id: 3n, sessionId: 2n });

    beforeEach(() => {
      jest.resetAllMocks();
      jest.useFakeTimers({ now: NOW });
      refresh_session.updateMany.mockResolvedValue({ count: 1 });
      refresh_token.findUnique.mockResolvedValue({ id: 3n, usedAt: null });
      refresh_session.findMany.mockResolvedValue([]);
    });

    afterEach(() => jest.useRealTimers());

    it('stores only the hash of a new token, and when it expires', async () => {
      const { token } = await repository.startSession(1n);

      expect(token).toMatch(/^[0-9a-f]{64}$/);
      expect(refresh_session.create).toHaveBeenCalledWith({
        data: {
          user: { connect: { id: 1n } },
          expiresAt,
          refreshTokens: {
            create: { tokenHash: hashRefreshToken(token), expiresAt },
          },
        },
      });
      expect(refresh_session.deleteMany).not.toHaveBeenCalled();
    });

    it('removes the expired sessions of a user who logs in', async () => {
      refresh_session.findMany.mockResolvedValue([{ id: 8n }, { id: 9n }]);

      await repository.startSession(1n);

      expect(refresh_session.findMany).toHaveBeenCalledWith({
        where: { userId: 1n, expiresAt: { lte: NOW } },
        select: { id: true },
      });
      expect(refresh_session.deleteMany).toHaveBeenCalledWith({
        where: { id: { in: [8n, 9n] } },
      });
    });

    it('revokes the access tokens together with the session, user row first', async () => {
      await repository.revokeSession(1n, 2n);

      expect(user.updateMany).toHaveBeenCalledWith({
        where: { id: 1n, isDeleted: false },
        data: { tokenVersion: { increment: 1 } },
      });
      expect(refresh_session.deleteMany).toHaveBeenCalledWith({
        where: { id: 2n },
      });
      expect(user.updateMany.mock.invocationCallOrder[0]).toBeLessThan(
        refresh_session.deleteMany.mock.invocationCallOrder[0],
      );
    });

    it('replaces an unused token', async () => {
      const result = (await rotate()) as { token: string };

      expect(result).toEqual({
        outcome: 'rotated',
        token: expect.stringMatching(/^[0-9a-f]{64}$/) as unknown,
      });
      expect(refresh_token.update).toHaveBeenCalledWith({
        where: { id: 3n },
        data: { usedAt: NOW },
      });
      expect(refresh_token.create).toHaveBeenCalledWith({
        data: {
          session: { connect: { id: 2n } },
          tokenHash: hashRefreshToken(result.token),
          expiresAt,
        },
      });
    });

    it('accepts a used token again within the grace period, which does not start over', async () => {
      refresh_token.findUnique.mockResolvedValue({
        id: 3n,
        usedAt: usedAgo(REFRESH_TOKEN_REUSE_GRACE_MS),
      });

      await expect(rotate()).resolves.toMatchObject({ outcome: 'rotated' });
      expect(refresh_token.update).not.toHaveBeenCalled();
    });

    it('reports a used token that comes back later', async () => {
      refresh_token.findUnique.mockResolvedValue({
        id: 3n,
        usedAt: usedAgo(REFRESH_TOKEN_REUSE_GRACE_MS + 1),
      });

      await expect(rotate()).resolves.toEqual({ outcome: 'reused' });
      expect(refresh_token.create).not.toHaveBeenCalled();
    });

    it('issues nothing for a session that a logout just ended', async () => {
      refresh_session.updateMany.mockResolvedValue({ count: 0 });

      await expect(rotate()).resolves.toEqual({ outcome: 'ended' });
      expect(refresh_token.create).not.toHaveBeenCalled();
    });
  });
});
