import { generateKeyPairSync } from 'node:crypto';
import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AuthenticationConf } from './authentication.conf';

describe('AuthenticationConf JWT_EXPIRES_IN', () => {
  let warn: jest.SpyInstance;

  beforeEach(() => {
    jest.spyOn(Logger.prototype, 'log').mockImplementation();
    warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation();
  });

  afterEach(() => jest.restoreAllMocks());

  const load = (
    expiresIn: string | undefined,
    secret = 'unit-test-secret-of-at-least-32-bytes',
  ) => {
    const values: Record<string, string | undefined> = {
      JWT_SECRET: secret,
      JWT_EXPIRES_IN: expiresIn,
      GOOGLE_CLIENT_SECRET: 'unit-test',
    };
    return new AuthenticationConf({
      get: (name: string) => values[name],
    } as unknown as ConfigService);
  };

  it.each(['1s', '15m', '1h', '60 minutes'])(
    'accepts %j without a warning',
    (value) => {
      expect(load(value).jwt_expire_in).toBe(value);
      expect(warn).not.toHaveBeenCalled();
    },
  );

  it.each(['3601s', '2h', '7d'])(
    'keeps %j, above the maximum, but warns',
    (value) => {
      expect(load(value).jwt_expire_in).toBe(value);
      expect(warn).toHaveBeenCalledTimes(1);
      expect(warn).toHaveBeenCalledWith(
        expect.stringContaining('maximum of 3600 seconds'),
      );
    },
  );

  it.each([
    ['3600', 3],
    ['3600000', 3600],
  ])('warns that %j has no unit and means %i seconds', (value, seconds) => {
    expect(load(value).jwt_expire_in).toBe(value);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalledWith(
      expect.stringContaining(`read as milliseconds (${seconds} seconds)`),
    );
  });

  it('names the real cause when the secret cannot sign', () => {
    const { privateKey } = generateKeyPairSync('ec', {
      namedCurve: 'P-256',
      privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
      publicKeyEncoding: { type: 'spki', format: 'pem' },
    });
    expect(() => load('15m', privateKey)).toThrow('must be a symmetric key');
  });

  it.each([undefined, ''])('rejects a missing value (%j)', (value) => {
    expect(() => load(value)).toThrow('JWT_EXPIRES_IN is not set');
  });

  it.each(['soon', '1 fortnight', '15m ', ' ', '1h30m'])(
    'rejects %j, which jsonwebtoken cannot parse',
    (value) => {
      expect(() => load(value)).toThrow(
        'JWT_EXPIRES_IN, which must be a time span',
      );
    },
  );

  // Without a unit jsonwebtoken reads milliseconds, so 900 expires at once.
  it.each(['0', '0s', '-1h', '900', '999ms'])(
    'rejects %j, which is under 1 second',
    (value) => {
      expect(() => load(value)).toThrow(
        'JWT_EXPIRES_IN must be at least 1 second',
      );
    },
  );
});
