import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as nodemailer from 'nodemailer';
import { EmailTemplateService } from './email-template.service';
import { MailingConfig } from './mailing.config';
import { MailingService } from './mailing.service';

jest.mock('nodemailer', () => ({ createTransport: jest.fn() }));

const LINK = 'https://app.test/reset?identity=abc';

describe('MailingService', () => {
  const sendMail = jest.fn();

  const createService = (env: Record<string, string>) => {
    (nodemailer.createTransport as jest.Mock).mockReturnValue({ sendMail });
    return new MailingService(
      new MailingConfig({
        get: (name: string) => env[name],
      } as unknown as ConfigService),
      new EmailTemplateService(),
    );
  };
  const configured = () =>
    createService({ EMAIL_USER: 'service@mail.test', EMAIL_PASS: 'secret' });

  beforeEach(() => {
    sendMail.mockReset();
    jest.spyOn(Logger.prototype, 'warn').mockImplementation();
  });

  it.each(['sendResetPassword', 'sendVerificationEmail'] as const)(
    '%s sends an HTML body with the link in it',
    async (method) => {
      await configured()[method]('jane@mail.test', '<b>jane</b>', LINK);

      expect(sendMail).toHaveBeenCalledTimes(1);
      const [mail] = sendMail.mock.calls[0] as [Record<string, string>];
      expect(mail).toMatchObject({
        from: 'service@mail.test',
        to: 'jane@mail.test',
      });
      // Handlebars escapes "=" in attributes
      expect(mail.html.replaceAll('&#x3D;', '=')).toContain(`href="${LINK}"`);
      expect(mail.html).not.toContain('<b>jane</b>');
    },
  );

  it('rejects when the mail server refuses the email', async () => {
    sendMail.mockRejectedValue(new Error('refused'));

    await expect(
      configured().sendResetPassword('jane@mail.test', 'jane', LINK),
    ).rejects.toThrow('refused');
  });

  it('rejects without contacting a server when it is not configured', async () => {
    await expect(
      createService({}).sendResetPassword('jane@mail.test', 'jane', LINK),
    ).rejects.toThrow('not configured');
    expect(sendMail).not.toHaveBeenCalled();
  });
});
