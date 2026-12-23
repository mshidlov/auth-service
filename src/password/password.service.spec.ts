import { ConflictException, ForbiddenException } from '@nestjs/common';
import type { AuthUtils } from '../auth/auth.util';
import type { TokenService } from '../auth/token.service';
import type { MailingService } from '../notifications/mailing.service';
import type { PasswordConfig } from './password.config';
import type { PasswordRepository } from './password.repository';
import { PasswordService } from './password.service';

const row = (password: string) => ({ password, salt: 's', iterations: 1 });

describe('PasswordService.updatePassword', () => {
  const save = jest.fn();

  // The stub treats a stored value as the hash of the identical plain text.
  const createService = (current: string, history: string[]) => {
    const repository = {
      getPassword: async () => row(current),
      getPasswordHistory: async () => history.map(row),
      updatePassword: save,
    };
    const authUtils = {
      isPasswordCorrect: async (
        saved: string,
        _s: string,
        _i: number,
        attempt: string,
      ) => saved === attempt,
      hashPassword: async (plain: string) => ({
        hash: plain,
        salt: 's',
        iterations: 1,
        pepperVersion: '1',
      }),
    };
    return new PasswordService(
      {} as PasswordConfig,
      repository as unknown as PasswordRepository,
      {} as TokenService,
      {} as MailingService,
      authUtils as unknown as AuthUtils,
    );
  };

  beforeEach(() => save.mockReset());

  it('accepts a password that was never used', async () => {
    await createService('current', ['older']).updatePassword(1, {
      oldPassword: 'current',
      newPassword: 'brand-new',
    });
    expect(save).toHaveBeenCalledTimes(1);
  });

  it.each(['current', 'older'])(
    'rejects the used password "%s"',
    async (newPassword) => {
      await expect(
        createService('current', ['older']).updatePassword(1, {
          oldPassword: 'current',
          newPassword,
        }),
      ).rejects.toThrow(ConflictException);
      expect(save).not.toHaveBeenCalled();
    },
  );

  it('rejects a wrong current password', async () => {
    await expect(
      createService('current', []).updatePassword(1, {
        oldPassword: 'wrong',
        newPassword: 'x',
      }),
    ).rejects.toThrow(ForbiddenException);
  });
});
