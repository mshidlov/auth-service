import { Module } from '@nestjs/common';
import { UserModule } from './user';
import { PassportModule } from '@nestjs/passport';
import { JwtModule, JwtSignOptions } from '@nestjs/jwt';

import { Reflector } from '@nestjs/core';
import * as process from 'node:process';
import { AuthenticationModule } from './auth/authentication.module';
import { GoogleStrategy, JwtStrategy } from './auth/strategies';
import { JwtGuard } from './auth/guards';
import { EmailModule } from './email/email.module';
import { PasswordModule } from './password/password.module';
import { DataAccessModule } from './data-access/data-access.module';
import { GlobalConfigurationsModule } from './global-configurations.module';
@Module({
  imports: [
    GlobalConfigurationsModule,
    DataAccessModule,
    PassportModule.register({ defaultStrategy: 'jwt', session: false }),
    JwtModule.register({
      global: true,
      secret: process.env.JWT_SECRET,
      signOptions: {
        expiresIn: process.env.JWT_EXPIRES_IN as JwtSignOptions['expiresIn'],
      },
    }),
    AuthenticationModule,
    UserModule,
    EmailModule,
    PasswordModule,
  ],
  providers: [JwtStrategy, GoogleStrategy, Reflector, JwtGuard],
})
export class AppModule {}
