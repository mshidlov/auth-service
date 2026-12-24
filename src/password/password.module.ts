import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { AuthenticationModule } from '../auth/authentication.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { PasswordConfig } from './password.config';
import { PasswordController } from './password.controller';
import { PasswordRepository } from './password.repository';
import { PasswordService } from './password.service';

@Module({
  imports: [ConfigModule, AuthenticationModule, NotificationsModule],
  controllers: [PasswordController],
  providers: [PasswordConfig, PasswordRepository, PasswordService],
})
export class PasswordModule {}
