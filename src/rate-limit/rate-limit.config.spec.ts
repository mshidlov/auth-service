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
});
