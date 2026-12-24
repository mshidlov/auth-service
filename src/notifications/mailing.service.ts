import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import * as nodemailer from 'nodemailer';
import { EmailContent, EmailTemplateService } from './email-template.service';
import { MailingConfig } from './mailing.config';

/** Every method rejects when the email could not be handed to the mail server. */
@Injectable()
export class MailingService {
  private readonly transporter: nodemailer.Transporter;

  constructor(
    private readonly mailingConfig: MailingConfig,
    private readonly emailTemplateService: EmailTemplateService,
  ) {
    this.transporter = nodemailer.createTransport({
      service: 'gmail', // or your email service
      auth: {
        user: mailingConfig.user,
        pass: mailingConfig.password,
      },
    });
  }

  sendVerificationEmail(
    email: string,
    username: string,
    validationLink: string,
  ): Promise<void> {
    return this.sendEmail(
      email,
      this.emailTemplateService.get('email-validation', {
        username,
        validationLink,
      }),
    );
  }

  sendResetPassword(
    email: string,
    username: string,
    resetPasswordLink: string,
  ): Promise<void> {
    return this.sendEmail(
      email,
      this.emailTemplateService.get('reset-password', {
        username,
        resetPasswordLink,
      }),
    );
  }

  private async sendEmail(to: string, content: EmailContent): Promise<void> {
    if (!this.mailingConfig.isConfigured) {
      throw new ServiceUnavailableException('Sending email is not configured');
    }
    await this.transporter.sendMail({
      from: this.mailingConfig.user,
      to,
      subject: content.subject,
      html: content.message,
    });
  }
}
