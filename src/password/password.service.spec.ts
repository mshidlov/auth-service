import { Logger } from '@nestjs/common';
import type { AuthenticationConf } from '../auth/authentication.conf';
import type { AuthUtils } from '../auth/auth.util';
import { TokenPurpose } from '../auth/token-purpose';
import { TokenService } from '../auth/token.service';
import type { MailingService } from '../notifications/mailing.service';
import { PasswordChangedException } from './exceptions';
import type { PasswordRepository } from './password.repository';
import { PasswordService } from './password.service';

const PAGE = 'https://app.test/reset?lang=en';
const EMAIL = 'jane@mail.test';

const row = (password: string, id = 3n) => ({
  id,
  password,
  salt: 's',
  iterations: 1,
});

describe('PasswordService', () => {
  const repository = {
    getPassword: jest.fn(),
    getPasswordHistory: jest.fn(),
    getResetEmail: jest.fn(),
    getResetEmailById: jest.fn(),
    updatePassword: jest.fn(),
  };
  const sendResetPassword = jest.fn();
  const logError = jest.fn();
  const tokens = new TokenService({
    jwt_secret: 'unit-test-secret-of-32-bytes-or-more',
    jwt_expire_in: '1s',
  } as AuthenticationConf);
  // The stub treats a stored value as the hash of the identical plain text.
  const authUtils = {
    isPasswordCorrect: async (saved: { password: string }, attempt: string) =>
      saved.password === attempt,
    hashPassword: async (plain: string) => ({
      hash: plain,
      salt: 's',
      iterations: 1,
      pepperVersion: '1',
    }),
  };
  const service = new PasswordService(
    { resetPasswordPageUrl: PAGE },
    repository as unknown as PasswordRepository,
    tokens,
    { sendResetPassword } as unknown as MailingService,
    authUtils as unknown as AuthUtils,
  );
  const resetEmail = (password: ReturnType<typeof row> | null) => ({
    id: 5n,
    userId: 1n,
    email: EMAIL,
    user: { id: 1n, username: 'jane', password },
  });
  const nextTurn = () => new Promise((resolve) => setImmediate(resolve));

  beforeEach(() => {
    jest.resetAllMocks();
    jest.spyOn(Logger.prototype, 'log').mockImplementation();
    jest.spyOn(Logger.prototype, 'error').mockImplementation(logError);
    repository.getPassword.mockResolvedValue({
      ...row('current'),
      user: { id: 1n, username: 'jane' },
    });
    repository.getPasswordHistory.mockResolvedValue([row('older', 2n)]);
  });

  describe('updatePassword', () => {
    const caller = { id: 1, account: 10, roles: [], permissions: [] };
    const update = (newPassword: string, oldPassword = 'current', userId = 1) =>
      service.updatePassword(caller, userId, { oldPassword, newPassword });

    it('accepts a password that was never used', async () => {
      await update('brand-new');
      expect(repository.getPassword).toHaveBeenCalledWith(1, 10);
      expect(repository.updatePassword).toHaveBeenCalledTimes(1);
    });

    it.each(['current', 'older'])(
      'answers 409 for the used password "%s"',
      async (newPassword) => {
        await expect(update(newPassword)).rejects.toMatchObject({
          status: 409,
        });
        expect(repository.updatePassword).not.toHaveBeenCalled();
      },
    );

    it('answers 400 for a password that contains the username', async () => {
      await expect(update('My-JANE-1')).rejects.toMatchObject({ status: 400 });
      expect(repository.updatePassword).not.toHaveBeenCalled();
    });

    it('answers 403 for a wrong current password', async () => {
      await expect(update('x', 'wrong')).rejects.toMatchObject({ status: 403 });
    });

    it('answers 403 for another user', async () => {
      await expect(update('x', 'current', 2)).rejects.toMatchObject({
        status: 403,
      });
      expect(repository.updatePassword).not.toHaveBeenCalled();
    });

    it('answers 403 for a user without a password', async () => {
      repository.getPassword.mockResolvedValue(null);
      await expect(update('x')).rejects.toMatchObject({ status: 403 });
    });

    it('answers 409 when the password changed in the meantime', async () => {
      repository.updatePassword.mockRejectedValue(
        new PasswordChangedException(),
      );
      await expect(update('x')).rejects.toMatchObject({ status: 409 });
    });
  });

  describe('forgotPassword', () => {
    it('does nothing for an unknown address', async () => {
      repository.getResetEmail.mockResolvedValue(null);
      await expect(service.forgotPassword(EMAIL)).resolves.toBeUndefined();
      await nextTurn();
      expect(sendResetPassword).not.toHaveBeenCalled();
    });

    it('does not wait for the mail server', async () => {
      repository.getResetEmail.mockResolvedValue(resetEmail(null));
      sendResetPassword.mockReturnValue(new Promise(() => {}));
      await expect(service.forgotPassword(EMAIL)).resolves.toBeUndefined();
      await nextTurn();
      expect(sendResetPassword).toHaveBeenCalledTimes(1);
    });

    it('succeeds when sending fails, and does not log the address', async () => {
      repository.getResetEmail.mockResolvedValue(resetEmail(null));
      sendResetPassword.mockRejectedValue(new Error(`no ${EMAIL}`));
      await service.forgotPassword(EMAIL);
      await nextTurn();
      expect(logError).toHaveBeenCalledTimes(1);
      expect(JSON.stringify(logError.mock.calls)).not.toContain(EMAIL);
    });
  });

  describe('resetPassword', () => {
    const requestToken = async (current: ReturnType<typeof row> | null) => {
      repository.getResetEmail.mockResolvedValue(resetEmail(current));
      repository.getResetEmailById.mockResolvedValue(resetEmail(current));
      await service.forgotPassword(EMAIL);
      await nextTurn();
      const [to, , link] = sendResetPassword.mock.calls[0] as string[];
      expect(to).toBe(EMAIL);
      const url = new URL(link);
      expect(url.searchParams.get('lang')).toBe('en');
      return url.searchParams.get('identity');
    };

    it.each([
      ['a password', row('current')],
      ['no password', null],
    ])('sets the password of a user with %s', async (_name, current) => {
      const token = await requestToken(current);
      await expect(service.resetPassword(token, 'new')).resolves.toEqual({
        userId: 1,
      });
      expect(repository.getResetEmailById).toHaveBeenCalledWith(5);
      expect(repository.updatePassword).toHaveBeenCalledWith(
        1,
        's',
        'new',
        1,
        '1',
        current,
      );
    });

    it.each([
      ['a password', row('current')],
      ['no password', null],
    ])(
      'answers 401 once the user with %s has a new one',
      async (_name, current) => {
        const token = await requestToken(current);
        repository.getResetEmailById.mockResolvedValue(
          resetEmail(row('new', 4n)),
        );
        await expect(
          service.resetPassword(token, 'another'),
        ).rejects.toMatchObject({ status: 401 });
        expect(repository.updatePassword).not.toHaveBeenCalled();
      },
    );

    it('answers 401 when the email was removed or the user blocked', async () => {
      const token = await requestToken(row('current'));
      repository.getResetEmailById.mockResolvedValue(null);
      await expect(service.resetPassword(token, 'new')).rejects.toMatchObject({
        status: 401,
      });
    });

    it.each([TokenPurpose.ACCESS, TokenPurpose.EMAIL_VERIFICATION])(
      'answers 401 for a token with audience %s',
      async (purpose) => {
        const token = await tokens.sign({ emailId: 5, passwordId: 3 }, purpose);
        await expect(service.resetPassword(token, 'new')).rejects.toMatchObject(
          { status: 401 },
        );
        expect(repository.getResetEmailById).not.toHaveBeenCalled();
      },
    );
  });
});
