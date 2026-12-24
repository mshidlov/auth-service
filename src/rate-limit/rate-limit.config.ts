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

/** Never repeats the value, which can contain a password. */
function parseRedisUrl(value: string | undefined): string | undefined {
  const url = value?.trim();
  if (!url) {
    return undefined;
  }
  const { protocol, hostname, pathname, search, hash } = URL.canParse(url)
    ? new URL(url)
    : ({} as Partial<URL>);
  if (
    !['redis:', 'rediss:'].includes(protocol) ||
    !hostname ||
    !/^(\/\d*)?$/.test(pathname) ||
    // The client would ignore these, also one that asks for TLS
    search ||
    hash
  ) {
    throw new Error(
      'REDIS_URL is not valid, expected redis[s]://[[user]:password@]host[:port][/database]',
    );
  }
  return url;
}

@Injectable()
export class RateLimitConfig {
  readonly loginPerAddress: RateLimit;
  readonly loginFailuresPerUsernameAndAddress: RateLimit;
  readonly loginFailuresPerUsername: RateLimit;
  readonly signupPerAddress: RateLimit;
  readonly refreshPerAddress: RateLimit;
  /** Unset if the counters are kept in the memory of this process. */
  readonly redisUrl?: string;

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
    this.redisUrl = parseRedisUrl(configService.get<string>('REDIS_URL'));
    if (
      !this.redisUrl &&
      configService.get<string>('NODE_ENV') === 'production' &&
      configService.get<string>('RATE_LIMIT_SINGLE_INSTANCE') !== 'true'
    ) {
      throw new Error(
        'REDIS_URL must be set when NODE_ENV is "production", because every instance would allow the full rate limits otherwise. If there is only ever one instance, set RATE_LIMIT_SINGLE_INSTANCE=true instead',
      );
    }
  }
}
