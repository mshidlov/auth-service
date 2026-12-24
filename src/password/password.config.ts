import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { parseHttpUrl } from '../http-url';

@Injectable()
export class PasswordConfig {
  readonly resetPasswordPageUrl?: string;

  constructor(configService: ConfigService) {
    this.resetPasswordPageUrl = parseHttpUrl(
      'PASSWORD_RESET_PAGE_URL',
      configService.get<string>('PASSWORD_RESET_PAGE_URL'),
    )?.href;
    if (!this.resetPasswordPageUrl) {
      new Logger(PasswordConfig.name).warn(
        'PASSWORD_RESET_PAGE_URL is not set: no password reset email will be sent',
      );
    }
  }
}
