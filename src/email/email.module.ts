import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { AuthenticationModule } from '../auth/authentication.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { EmailConfig } from './email.config';
import { EmailController } from './email.controller';
import { EmailRepository } from './email.repository';
import { EmailService } from './email.service';

@Module({
  imports: [ConfigModule, AuthenticationModule, NotificationsModule],
  controllers: [EmailController],
  providers: [EmailConfig, EmailRepository, EmailService],
})
export class EmailModule {}
