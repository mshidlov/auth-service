import { PrismaService } from '../data-access';
import { Prisma } from '../generated/prisma/client';
import { AuthenticationRepository } from './authentication.repository';

describe('AuthenticationRepository', () => {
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
