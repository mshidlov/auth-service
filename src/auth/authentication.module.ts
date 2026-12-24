import { Module } from '@nestjs/common';
import { AuthenticationService } from './authentication.service';
import { AuthenticationRepository } from './authentication.repository';
import { AuthUtils } from './auth.util';
import { PrismaService } from '../data-access';
import { TokenService } from './token.service';
import { AuthenticationController } from './authentication.controller';
import { AuthOptions } from './entities/auth-options.dto';
import { AuthenticationConf } from './authentication.conf';
import { createAuthOptions } from './auth-options.factory';

@Module({
  controllers: [AuthenticationController],
  providers: [
    {
      provide: AuthOptions,
      useFactory: (conf: AuthenticationConf) =>
        createAuthOptions(conf.password_pepper),
      inject: [AuthenticationConf],
    },
    PrismaService,
    TokenService,
    AuthUtils,
    AuthenticationRepository,
    AuthenticationService,
  ],
  // AuthenticationRepository is for JwtStrategy, which AppModule provides
  exports: [AuthenticationRepository, AuthUtils, TokenService],
})
export class AuthenticationModule {}
