import { Global, Module } from '@nestjs/common';
import { AuthenticationConf } from './auth/authentication.conf';
import { ConfigModule } from '@nestjs/config';
import { RateLimitConfig } from './rate-limit/rate-limit.config';
@Global()
@Module({
  imports: [ConfigModule],
  providers: [AuthenticationConf, RateLimitConfig],
  exports: [AuthenticationConf, RateLimitConfig],
})
export class GlobalConfigurationsModule {}
