import { PrismaService } from '../data-access';
import { PasswordRepository } from './password.repository';

describe('PasswordRepository', () => {
  it('ends the sessions of the user when the password changes', async () => {
    const connection = {
      password: { create: jest.fn() },
      refresh_session: { deleteMany: jest.fn() },
      user: { updateMany: jest.fn() },
    };
    const repository = new PasswordRepository({
      $transaction: async (run: (it: typeof connection) => unknown) =>
        run(connection),
    } as unknown as PrismaService);

    await repository.updatePassword(7, 'salt', 'hash', 1, '1', null);

    expect(connection.refresh_session.deleteMany).toHaveBeenCalledWith({
      where: { userId: 7n },
    });
    expect(connection.user.updateMany).toHaveBeenCalledWith({
      where: { id: 7n, isDeleted: false },
      data: { tokenVersion: { increment: 1 } },
    });
  });
});
