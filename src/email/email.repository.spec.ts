import { PrismaService } from '../data-access';
import { Prisma } from '../generated/prisma/client';
import { EmailRepository } from './email.repository';
import { LimitationExceedException, UniqueException } from './exceptions';

describe('EmailRepository', () => {
  const connection = {
    user: { findFirst: jest.fn() },
    user_email: {
      count: jest.fn(),
      create: jest.fn(),
      deleteMany: jest.fn(),
      findFirst: jest.fn(),
      updateMany: jest.fn(),
    },
  };
  const repository = new EmailRepository({
    ...connection,
    $transaction: (run: (it: typeof connection) => unknown) => run(connection),
  } as unknown as PrismaService);
  const create = () => repository.createEmail(1, 10, 'jane@mail.test', 2);

  beforeEach(() => {
    jest.resetAllMocks();
    connection.user.findFirst.mockResolvedValue({ id: 1n });
  });

  it.each([
    [0, true],
    [1, false],
  ])('with %i emails, adds one with isPrimary %s', async (count, isPrimary) => {
    connection.user_email.count.mockResolvedValue(count);
    await create();
    expect(connection.user_email.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: {
          email: 'jane@mail.test',
          isPrimary,
          user: { connect: { id: 1n } },
        },
      }),
    );
  });

  it.each([2, 3])('refuses another email with %i of 2', async (count) => {
    connection.user_email.count.mockResolvedValue(count);
    await expect(create()).rejects.toThrow(LimitationExceedException);
    expect(connection.user_email.create).not.toHaveBeenCalled();
  });

  it('adds nothing for a user who is not active in the account', async () => {
    connection.user.findFirst.mockResolvedValue(null);
    await expect(create()).resolves.toBeNull();
    expect(connection.user.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 1n, accountId: 10n, isDeleted: false, isBlocked: false },
      }),
    );
    expect(connection.user_email.create).not.toHaveBeenCalled();
  });

  it('names the error for an email that exists', async () => {
    connection.user_email.count.mockResolvedValue(0);
    connection.user_email.create.mockRejectedValue(
      new Prisma.PrismaClientKnownRequestError('failed', {
        code: 'P2002',
        clientVersion: 'test',
      }),
    );
    await expect(create()).rejects.toThrow(UniqueException);
  });

  it('reads and deletes only emails of the user in the account', async () => {
    connection.user_email.deleteMany.mockResolvedValue({ count: 0 });
    const where = {
      id: 5n,
      userId: 1n,
      user: { accountId: 10n, isDeleted: false },
    };

    await repository.getEmail(1, 10, 5);
    await expect(repository.deleteEmail(1, 10, 5)).resolves.toBe(false);

    expect(connection.user_email.findFirst).toHaveBeenCalledWith({ where });
    expect(connection.user_email.deleteMany).toHaveBeenCalledWith({ where });
  });
});
