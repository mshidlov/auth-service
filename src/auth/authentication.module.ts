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
import { createRateLimitStore } from '../rate-limit/rate-limit-store.factory';
import { RateLimitConfig } from '../rate-limit/rate-limit.config';
import { RATE_LIMIT_STORE } from '../rate-limit/rate-limit.store';

@Module({
  controllers: [AuthenticationController],
  providers: [
    {
      provide: AuthOptions,
      useFactory: (conf: AuthenticationConf) =>
        createAuthOptions(conf.password_pepper),
      inject: [AuthenticationConf],
    },
    {
      provide: RATE_LIMIT_STORE,
      useFactory: createRateLimitStore,
      inject: [RateLimitConfig],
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
