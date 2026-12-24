import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { EmailTemplateService } from './email-template.service';
import { MailingConfig } from './mailing.config';
import { MailingService } from './mailing.service';

@Module({
  imports: [ConfigModule],
  providers: [MailingConfig, EmailTemplateService, MailingService],
  exports: [MailingService],
})
export class NotificationsModule {}
