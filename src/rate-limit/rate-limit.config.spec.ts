import { ConfigService } from '@nestjs/config';
import { RateLimitConfig } from './rate-limit.config';

const config = (values: Record<string, string> = {}) =>
  new RateLimitConfig({
    get: (name: string) => values[name],
  } as unknown as ConfigService);

const LIMITS = [
  ['RATE_LIMIT_LOGIN_ADDRESS', 'loginPerAddress', 20, 60],
  [
    'RATE_LIMIT_LOGIN_USERNAME_ADDRESS',
    'loginFailuresPerUsernameAndAddress',
    5,
    15 * 60,
  ],
  ['RATE_LIMIT_LOGIN_USERNAME', 'loginFailuresPerUsername', 50, 15 * 60],
  ['RATE_LIMIT_SIGNUP_ADDRESS', 'signupPerAddress', 10, 60 * 60],
  ['RATE_LIMIT_REFRESH_ADDRESS', 'refreshPerAddress', 30, 60],
] as const;

describe('RateLimitConfig', () => {
  it.each(LIMITS)(
    '%s sets %s, by default %d per %d seconds',
    (variable, property, max, seconds) => {
      for (const value of [undefined, '', ' ']) {
        expect(config({ [variable]: value })[property]).toMatchObject({
          max,
          windowMs: seconds * 1000,
        });
      }
      expect(config({ [variable]: ' 7/8 ' })[property]).toMatchObject({
        max: 7,
        windowMs: 8000,
      });
    },
  );

  it('gives every limit counters of its own', () => {
    const limits = config();
    const names = LIMITS.map(([, property]) => limits[property].name);

    expect(new Set(names).size).toBe(LIMITS.length);
  });

  it.each([
    'off',
    '0',
    '5',
    '5/',
    '/60',
    '0/60',
    '5/0',
    '-5/60',
    '5.5/60',
    '5/60/1',
    '5/86401',
    '1000001/60',
    '1e3/60',
  ])('refuses %p', (value) => {
    expect(() => config({ RATE_LIMIT_LOGIN_USERNAME: value })).toThrow(
      'RATE_LIMIT_LOGIN_USERNAME',
    );
  });

  describe('REDIS_URL', () => {
    it.each([
      'redis://localhost',
      'rediss://user:p%40ss@redis.example.com:6380/2',
      'redis://:secret@[::1]:6379/',
    ])('accepts %p', (value) => {
      expect(config({ REDIS_URL: ` ${value} ` }).redisUrl).toBe(value);
    });

    it.each([
      'localhost:6379',
      'http://:hunter2@localhost',
      'redis://',
      'redis://:hunter2@localhost/name',
      'redis://:hunter2@localhost/0?ssl=true',
      'redis://:hunter2@localhost/0#1',
      'redis://:hunter2@local host',
    ])('refuses %p without repeating it', (value) => {
      let message = '';
      try {
        config({ REDIS_URL: value });
      } catch (error) {
        message = (error as Error).message;
      }
      expect(message).toContain('REDIS_URL is not valid');
      expect(message).not.toContain('hunter2');
    });

    it('is required in production, unless there is one instance only', () => {
      const production = { NODE_ENV: 'production' };

      for (const value of [undefined, '', 'false', '1', 'TRUE']) {
        expect(() =>
          config({ ...production, RATE_LIMIT_SINGLE_INSTANCE: value }),
        ).toThrow('REDIS_URL must be set');
      }
      expect(
        config({ ...production, RATE_LIMIT_SINGLE_INSTANCE: 'true' }).redisUrl,
      ).toBeUndefined();
      expect(
        config({ ...production, REDIS_URL: 'redis://localhost' }).redisUrl,
      ).toBe('redis://localhost');
      expect(config().redisUrl).toBeUndefined();
    });
  });
});
