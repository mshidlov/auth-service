import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { RateLimit } from './rate-limit.store';

const MAX_COUNT = 1_000_000;
const MAX_WINDOW_SECONDS = 24 * 60 * 60;

function parseRateLimit(
  variable: string,
  value: string | undefined,
  defaultValue: string,
  name: string,
): RateLimit {
  const setting = value?.trim() || defaultValue;
  const [max, seconds] = /^[1-9]\d*\/[1-9]\d*$/.test(setting)
    ? setting.split('/').map(Number)
    : [];
  if (!max || max > MAX_COUNT || seconds > MAX_WINDOW_SECONDS) {
    throw new Error(
      `${variable} "${value}" is not valid, expected <count>/<seconds>, such as ${defaultValue} (at most ${MAX_COUNT}/${MAX_WINDOW_SECONDS})`,
    );
  }
  return { name, max, windowMs: seconds * 1000 };
}

@Injectable()
export class RateLimitConfig {
  readonly loginPerAddress: RateLimit;
  readonly loginFailuresPerUsernameAndAddress: RateLimit;
  readonly loginFailuresPerUsername: RateLimit;
  readonly signupPerAddress: RateLimit;
  readonly refreshPerAddress: RateLimit;

  constructor(configService: ConfigService) {
    const limit = (variable: string, defaultValue: string, name: string) =>
      parseRateLimit(
        variable,
        configService.get<string>(variable),
        defaultValue,
        name,
      );

    this.loginPerAddress = limit(
      'RATE_LIMIT_LOGIN_ADDRESS',
      '20/60',
      'login attempts per address',
    );
    this.loginFailuresPerUsernameAndAddress = limit(
      'RATE_LIMIT_LOGIN_USERNAME_ADDRESS',
      '5/900',
      'login failures per username and address',
    );
    this.loginFailuresPerUsername = limit(
      'RATE_LIMIT_LOGIN_USERNAME',
      '50/900',
      'login failures per username',
    );
    this.signupPerAddress = limit(
      'RATE_LIMIT_SIGNUP_ADDRESS',
      '10/3600',
      'signup attempts per address',
    );
    this.refreshPerAddress = limit(
      'RATE_LIMIT_REFRESH_ADDRESS',
      '30/60',
      'refresh attempts per address',
    );
  }
}
