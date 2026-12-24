import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { parseHttpUrl } from '../http-url';

const DEFAULT_MAX_ASSOCIATED_EMAILS = 5;

@Injectable()
export class EmailConfig {
  /** Where this service is reachable from outside, including GLOBAL_PREFIX. */
  readonly verificationHost?: string;
  readonly maxAssociatedEmails: number;

  constructor(configService: ConfigService) {
    this.verificationHost = parseHttpUrl(
      'VERIFICATION_HOST',
      configService.get<string>('VERIFICATION_HOST'),
    )?.href.replace(/\/+$/, '');
    if (!this.verificationHost) {
      new Logger(EmailConfig.name).warn(
        'VERIFICATION_HOST is not set: no verification email will be sent',
      );
    }
    this.maxAssociatedEmails = Number(
      configService.get<string>('MAX_ASSOCIATED_EMAILS') ||
        DEFAULT_MAX_ASSOCIATED_EMAILS,
    );
    if (
      !Number.isInteger(this.maxAssociatedEmails) ||
      this.maxAssociatedEmails < 1
    ) {
      throw new Error('MAX_ASSOCIATED_EMAILS must be a positive whole number');
    }
  }
}
