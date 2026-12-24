import { PrismaService } from '../data-access';
import { Prisma } from '../generated/prisma/client';
import { AuthUtils } from './auth.util';
import { AuthenticationRepository } from './authentication.repository';
import { AuthenticationService } from './authentication.service';
import { TokenPurpose } from './token-purpose';
import { TokenService } from './token.service';

describe('AuthenticationRepository', () => {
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
            refreshToken: { token: 'refresh' },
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
        user_email: { deleteMany: () => Promise.resolve({ count: 0 }) },
        user_role: { create: createUserRole },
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

  describe('getOrCreateUserRefreshToken', () => {
    const upsert = jest.fn();
    const findUnique = jest.fn();
    const repository = new AuthenticationRepository({
      refresh_token: { upsert, findUnique },
    } as unknown as PrismaService);
    const prismaError = (code: string) =>
      new Prisma.PrismaClientKnownRequestError('failed', {
        code,
        clientVersion: 'test',
      });

    beforeEach(() => jest.resetAllMocks());

    it('returns the token a concurrent login stored first', async () => {
      upsert.mockRejectedValue(prismaError('P2002'));
      findUnique.mockResolvedValue({ token: 'stored' });

      await expect(repository.getOrCreateUserRefreshToken(1n)).resolves.toEqual(
        { token: 'stored' },
      );
      expect(findUnique).toHaveBeenCalledWith({ where: { userId: 1n } });
    });

    it('rethrows when that token is already gone', async () => {
      const error = prismaError('P2002');
      upsert.mockRejectedValue(error);
      findUnique.mockResolvedValue(null);

      await expect(repository.getOrCreateUserRefreshToken(1n)).rejects.toBe(
        error,
      );
    });

    it.each([
      ['another database error', prismaError('P2025')],
      ['an unknown error', new Error('connection lost')],
    ])('rethrows %s', async (_name, error) => {
      upsert.mockRejectedValue(error);

      await expect(repository.getOrCreateUserRefreshToken(1n)).rejects.toBe(
        error,
      );
      expect(findUnique).not.toHaveBeenCalled();
    });
  });
});
