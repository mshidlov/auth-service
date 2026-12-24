import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

@Injectable()
export class MailingConfig {
  readonly user?: string;
  readonly password?: string;

  constructor(configService: ConfigService) {
    this.user = configService.get<string>('EMAIL_USER');
    this.password = configService.get<string>('EMAIL_PASS');
    if (!this.isConfigured) {
      new Logger(MailingConfig.name).warn(
        'EMAIL_USER or EMAIL_PASS is not set: no email will be sent',
      );
    }
  }

  get isConfigured(): boolean {
    return !!this.user && !!this.password;
  }
}
