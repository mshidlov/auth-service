import { PrismaService } from '../data-access';
import { password, Prisma } from '../generated/prisma/client';
import { PasswordChangedException } from './exceptions';
import { PasswordRepository } from './password.repository';

describe('PasswordRepository', () => {
  const connection = {
    password: { create: jest.fn(), deleteMany: jest.fn() },
    password_history: { create: jest.fn() },
    refresh_session: { deleteMany: jest.fn() },
    user: { updateMany: jest.fn() },
    user_email: { findFirst: jest.fn() },
  };
  const repository = new PasswordRepository({
    ...connection,
    $transaction: async (run: (it: typeof connection) => unknown) =>
      run(connection),
  } as unknown as PrismaService);
  const old = {
    id: 3n,
    userId: 7n,
    salt: 's',
    iterations: 1,
    password: 'old',
    pepperVersion: '1',
    createdAt: new Date(1),
    updatedAt: new Date(2),
  };
  const update = (current: password | null) =>
    repository.updatePassword(7, 'salt', 'hash', 1, '1', current);

  beforeEach(() => {
    jest.resetAllMocks();
    connection.password.deleteMany.mockResolvedValue({ count: 1 });
  });

  it('moves the old password to the history and ends the sessions', async () => {
    // As read by getPassword, with a relation that the history has no column for
    await update({ ...old, user: {} } as password);
    expect(connection.password.deleteMany).toHaveBeenCalledWith({
      where: { id: 3n, userId: 7n },
    });
    expect(connection.password_history.create).toHaveBeenCalledWith({
      data: old,
    });
    expect(connection.refresh_session.deleteMany).toHaveBeenCalledWith({
      where: { userId: 7n },
    });
    expect(connection.user.updateMany).toHaveBeenCalledWith({
      where: { id: 7n, isDeleted: false },
      data: { tokenVersion: { increment: 1 } },
    });
    expect(connection.password.create).toHaveBeenCalledTimes(1);
  });

  it('refuses when another request replaced the password first', async () => {
    connection.password.deleteMany.mockResolvedValue({ count: 0 });
    await expect(update(old)).rejects.toThrow(PasswordChangedException);
    expect(connection.password.create).not.toHaveBeenCalled();
  });

  it('refuses when another request created the first password', async () => {
    connection.password.create.mockRejectedValue(
      new Prisma.PrismaClientKnownRequestError('failed', {
        code: 'P2002',
        clientVersion: 'test',
      }),
    );
    await expect(update(null)).rejects.toThrow(PasswordChangedException);
  });

  it('finds only verified emails of active users for a reset', async () => {
    const active = {
      isVerified: true,
      user: { isDeleted: false, isBlocked: false },
    };
    await repository.getResetEmail('jane@mail.test');
    await repository.getResetEmailById(5);
    expect(connection.user_email.findFirst).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        where: { email: { equals: 'jane@mail.test' }, ...active },
      }),
    );
    expect(connection.user_email.findFirst).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({ where: { id: 5n, ...active } }),
    );
  });
});
