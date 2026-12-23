import { Logger } from '@nestjs/common';
import { checkDatabaseTls } from './database-tls';
import { parseDatabaseUrl } from './database-url';
import { PrismaService } from './prisma.service';

const REMOTE = 'mysql://dbuser:top-secret@db.internal:3306/auth';

const check = (url: string, nodeEnv?: string, allowInsecure?: string) =>
  checkDatabaseTls(parseDatabaseUrl(url).config, nodeEnv, allowInsecure);

describe('checkDatabaseTls', () => {
  it.each([
    REMOTE,
    `${REMOTE}?sslaccept=accept_invalid_certs`,
    // ssl* without sslaccept does not verify the certificate.
    `${REMOTE}?sslpassword=hunter2`,
    // The driver ignores an empty socket path and connects to the host.
    `${REMOTE}?socket=`,
    'mysql://u:top-secret@10.0.0.5/auth',
    'mysql://u:top-secret@127.0.0.1.example.com/auth',
    'mysql://u:top-secret@localhost.example.com/auth',
    'mysql://u:top-secret@[2001:db8::1]/auth',
  ])('refuses %s in production', (url) => {
    let message = '';
    try {
      check(url, 'production');
    } catch (error) {
      message = (error as Error).message;
    }

    expect(message).toContain('sslaccept=strict');
    expect(message).toContain('DATABASE_ALLOW_INSECURE=true');
    expect(message).not.toMatch(/top-secret|hunter2/);
  });

  it.each([
    `${REMOTE}?sslaccept=strict`,
    `${REMOTE}?socket=/var/run/mysqld/mysqld.sock`,
    'mysql://u:p@localhost/auth',
    'mysql://u:p@LOCALHOST/auth',
    'mysql://u:p@127.0.0.1/auth',
    'mysql://u:p@127.8.9.10/auth',
    'mysql://u:p@[::1]/auth',
  ])('accepts %s in production without a warning', (url) => {
    expect(check(url, 'production')).toBeUndefined();
    expect(check(url, 'production', 'true')).toBeUndefined();
  });

  it('lets DATABASE_ALLOW_INSECURE=true through with a warning', () => {
    const warning = check(REMOTE, 'production', 'true');

    expect(warning).toContain('DATABASE_ALLOW_INSECURE');
    expect(warning).not.toContain('top-secret');
  });

  it.each(['', 'false', '1', 'TRUE', 'yes', ' true'])(
    'does not take DATABASE_ALLOW_INSECURE=%p as an opt-out',
    (value) => {
      expect(() => check(REMOTE, 'production', value)).toThrow(
        'must use verified TLS',
      );
    },
  );

  it.each([undefined, 'development', 'test'])(
    'changes nothing with NODE_ENV=%p',
    (nodeEnv) => {
      expect(check(REMOTE, nodeEnv)).toBeUndefined();
    },
  );
});

describe('PrismaService', () => {
  const originalEnv = process.env;
  let warn: jest.SpyInstance;

  beforeEach(() => {
    process.env = {
      ...originalEnv,
      NODE_ENV: 'production',
      DATABASE_URL: REMOTE,
    };
    delete process.env.DATABASE_ALLOW_INSECURE;
    warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation();
    jest.spyOn(console, 'log').mockImplementation();
  });

  afterEach(() => {
    process.env = originalEnv;
    jest.restoreAllMocks();
  });

  it('cannot be created in production without verified TLS', () => {
    expect(() => new PrismaService()).toThrow('must use verified TLS');
  });

  it('logs a warning when the opt-out is used', () => {
    process.env.DATABASE_ALLOW_INSECURE = 'true';

    expect(() => new PrismaService()).not.toThrow();
    expect(warn).toHaveBeenCalledWith(
      expect.stringContaining('DATABASE_ALLOW_INSECURE'),
    );
  });
});
