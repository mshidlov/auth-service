import { Logger } from '@nestjs/common';
import type { AuthenticationConf } from '../auth/authentication.conf';
import { TokenPurpose } from '../auth/token-purpose';
import { TokenService } from '../auth/token.service';
import type { MailingService } from '../notifications/mailing.service';
import type { EmailRepository } from './email.repository';
import { EmailService } from './email.service';
import { LimitationExceedException, UniqueException } from './exceptions';

const HOST = 'https://auth.test/prefix';

describe('EmailService', () => {
  const caller = { id: 1, account: 10, roles: [], permissions: [] };
  const row = {
    id: 5n,
    userId: 1n,
    email: 'jane@mail.test',
    isPrimary: true,
    isVerified: false,
    user: { username: 'jane' },
  };
  const repository = {
    createEmail: jest.fn(),
    getEmail: jest.fn(),
    getEmails: jest.fn(),
    deleteEmail: jest.fn(),
    verifyEmail: jest.fn(),
  };
  const sendVerificationEmail = jest.fn();
  const logError = jest.fn();
  const tokens = new TokenService({
    jwt_secret: 'unit-test-secret-of-32-bytes-or-more',
    jwt_expire_in: '1s',
  } as AuthenticationConf);
  const service = new EmailService(
    { verificationHost: HOST, maxAssociatedEmails: 5 },
    tokens,
    { sendVerificationEmail } as unknown as MailingService,
    repository as unknown as EmailRepository,
  );
  const add = (userId = 1) =>
    service.createEmail(caller, userId, { email: row.email });
  const sign = (claims: object, purpose = TokenPurpose.EMAIL_VERIFICATION) =>
    tokens.sign(claims, purpose);

  beforeEach(() => {
    jest.resetAllMocks();
    jest.spyOn(Logger.prototype, 'error').mockImplementation(logError);
    repository.createEmail.mockResolvedValue(row);
    repository.verifyEmail.mockResolvedValue(true);
  });

  it('sends a link to the verify route, with a token that it accepts', async () => {
    await expect(add()).resolves.toMatchObject({ id: 5, email: row.email });

    const [to, username, link] = sendVerificationEmail.mock.calls[0] as [
      string,
      string,
      string,
    ];
    expect([to, username]).toEqual([row.email, 'jane']);
    const start = `${HOST}/user/1/email/5/verify/`;
    expect(link.startsWith(start)).toBe(true);
    await service.verifyEmail(1, 5, link.slice(start.length));
    expect(repository.verifyEmail).toHaveBeenCalledWith(1, 5);
  });

  it('answers 403 when the caller adds an email to another user', async () => {
    await expect(add(2)).rejects.toMatchObject({ status: 403 });
    expect(repository.createEmail).not.toHaveBeenCalled();
  });

  it('keeps the email when sending fails, and does not log the address', async () => {
    sendVerificationEmail.mockRejectedValue(new Error(`no ${row.email}`));
    await expect(add()).resolves.toMatchObject({ id: 5 });
    expect(logError).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(logError.mock.calls)).not.toContain(row.email);
  });

  it.each([
    [new UniqueException('x'), 'Email already exists'],
    [new LimitationExceedException('x'), 'Cannot add more than 5 emails'],
  ])('answers 409 for %s', async (error, message) => {
    repository.createEmail.mockRejectedValue(error);
    await expect(add()).rejects.toMatchObject({ status: 409, message });
  });

  it.each<[string, () => Promise<string>]>([
    ['another email', () => sign({ userId: 1, emailId: 6 })],
    ['another user', () => sign({ userId: 2, emailId: 5 })],
    ['no claims', () => sign({})],
    [
      'the access purpose',
      () => sign({ userId: 1, emailId: 5 }, TokenPurpose.ACCESS),
    ],
    ['a bad signature', async () => `${await sign({})}x`],
  ])('answers 401 for a token with %s', async (_name, token) => {
    await expect(
      service.verifyEmail(1, 5, await token()),
    ).rejects.toMatchObject({ status: 401 });
    expect(repository.verifyEmail).not.toHaveBeenCalled();
  });

  it('answers 404 for an email or user that is not found', async () => {
    const notFound = { status: 404 };
    repository.verifyEmail.mockResolvedValue(false);
    const token = await sign({ userId: 1, emailId: 5 });
    await expect(service.verifyEmail(1, 5, token)).rejects.toMatchObject(
      notFound,
    );
    await expect(service.getEmail(1, 10, 5)).rejects.toMatchObject(notFound);
    await expect(service.getEmails(1, 10)).rejects.toMatchObject(notFound);
    await expect(service.deleteEmail(1, 10, 5)).rejects.toMatchObject(notFound);
  });
});
