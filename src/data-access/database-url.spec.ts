import { resolve } from 'node:path';
import { getCACertificates } from 'node:tls';
import { parseDatabaseUrl } from './database-url';

describe('parseDatabaseUrl', () => {
  it('extracts host, port, user, password and database', () => {
    const { config, masked } = parseDatabaseUrl(
      'mysql://dbuser:s3cret@db.internal:3307/auth',
    );

    expect(config).toEqual({
      host: 'db.internal',
      port: 3307,
      user: 'dbuser',
      password: 's3cret',
      database: 'auth',
      allowPublicKeyRetrieval: true,
    });
    expect(masked).toBe('mysql://dbuser:*****@db.internal:3307/auth');
  });

  it('keeps colons in the password', () => {
    const { config, masked } = parseDatabaseUrl(
      'mysql://dbuser:alpha:beta@localhost:3306/auth',
    );

    expect(config.password).toBe('alpha:beta');
    expect(config.host).toBe('localhost');
    expect(masked).toBe('mysql://dbuser:*****@localhost:3306/auth');
  });

  it('keeps @ in the password and splits on the last one', () => {
    const { config } = parseDatabaseUrl(
      'mysql://dbuser:p@ss:w@rd@localhost:3306/auth',
    );

    expect(config.user).toBe('dbuser');
    expect(config.password).toBe('p@ss:w@rd');
    expect(config.host).toBe('localhost');
  });

  it('passes the password raw, without percent-decoding', () => {
    const { config } = parseDatabaseUrl(
      'mysql://dbuser:100%25!@localhost/auth',
    );

    expect(config.password).toBe('100%25!');
  });

  it('defaults the port and omits a missing password', () => {
    const { config, masked } = parseDatabaseUrl(
      'mysql://dbuser@localhost/auth',
    );

    expect(config.port).toBe(3306);
    expect(config.user).toBe('dbuser');
    expect(config).not.toHaveProperty('password');
    expect(masked).toBe('mysql://dbuser@localhost/auth');
  });

  it('accepts an IPv6 host', () => {
    const { config } = parseDatabaseUrl('mysql://dbuser:pw@[::1]:3306/auth');

    expect(config.host).toBe('::1');
    expect(config.port).toBe(3306);
  });

  it('translates pool and timeout parameters', () => {
    const { config } = parseDatabaseUrl(
      'mysql://u:p@localhost/auth?connection_limit=5&connect_timeout=7&pool_timeout=20&socket_timeout=30&socket=/var/run/mysqld/mysqld.sock',
    );

    expect(config.connectionLimit).toBe(5);
    expect(config.connectTimeout).toBe(7000);
    expect(config.acquireTimeout).toBe(20000);
    expect(config.socketTimeout).toBe(30000);
    expect(config.socketPath).toBe('/var/run/mysqld/mysqld.sock');
  });

  describe('TLS', () => {
    const readFile = jest.fn((path: string) => Buffer.from(`file:${path}`));
    const certificateBaseDir = resolve('/srv/app/prisma');

    beforeEach(() => readFile.mockClear());

    it('leaves TLS off when no ssl parameter is present', () => {
      const { config } = parseDatabaseUrl('mysql://u:p@localhost/auth');

      expect(config).not.toHaveProperty('ssl');
    });

    it('verifies the server certificate with sslaccept=strict', () => {
      const { config } = parseDatabaseUrl(
        'mysql://u:p@localhost/auth?sslaccept=strict',
      );

      expect(config.ssl).toEqual({
        rejectUnauthorized: true,
        ca: getCACertificates('default'),
        checkServerIdentity: expect.any(Function) as unknown,
      });
    });

    it('allows public key retrieval only without verified TLS', () => {
      const allowed = (params: string) =>
        parseDatabaseUrl(`mysql://u:p@localhost/auth${params}`).config
          .allowPublicKeyRetrieval;

      expect(allowed('?sslaccept=strict')).toBe(false);
      expect(allowed('?sslaccept=accept_invalid_certs')).toBe(true);
      expect(allowed('')).toBe(true);
    });

    it('loads sslcert as the CA, relative to the prisma folder, and defaults to accept_invalid_certs', () => {
      const { config } = parseDatabaseUrl(
        'mysql://u:p@localhost/auth?sslcert=./certs/ca.pem',
        { readFile, certificateBaseDir },
      );

      const expectedPath = resolve(certificateBaseDir, './certs/ca.pem');
      expect(readFile).toHaveBeenCalledWith(expectedPath);
      expect(config.ssl).toEqual({
        rejectUnauthorized: false,
        ca: Buffer.from(`file:${expectedPath}`),
      });
    });

    it('loads sslidentity as a PKCS#12 bundle with its password and masks it', () => {
      const identity = resolve('/etc/ssl/client.p12');
      const { config, masked } = parseDatabaseUrl(
        `mysql://u:p@localhost/auth?sslaccept=strict&sslidentity=${identity}&sslpassword=hunter2`,
        { readFile, certificateBaseDir },
      );

      expect(readFile).toHaveBeenCalledWith(identity);
      expect(config.ssl).toMatchObject({
        rejectUnauthorized: true,
        pfx: Buffer.from(`file:${identity}`),
        passphrase: 'hunter2',
      });
      expect(masked).not.toContain('hunter2');
      expect(masked).toContain('sslpassword=*****');
    });

    it('rejects an unknown sslaccept value', () => {
      expect(() =>
        parseDatabaseUrl('mysql://u:p@localhost/auth?sslaccept=maybe'),
      ).toThrow('Unsupported sslaccept value "maybe"');
    });
  });

  it('rejects parameters it cannot translate instead of dropping them', () => {
    expect(() =>
      parseDatabaseUrl('mysql://u:p@localhost/auth?sslmode=require&foo=1'),
    ).toThrow('Unsupported DATABASE_URL parameter(s): sslmode, foo');
  });

  it('rejects a non-positive numeric parameter', () => {
    expect(() =>
      parseDatabaseUrl('mysql://u:p@localhost/auth?connection_limit=0'),
    ).toThrow('connection_limit must be a positive number');
  });

  it('rejects a missing URL and a non-MySQL scheme', () => {
    expect(() => parseDatabaseUrl(undefined)).toThrow(
      'DATABASE_URL is not set',
    );
    expect(() => parseDatabaseUrl('postgresql://u:p@localhost/auth')).toThrow(
      'DATABASE_URL must start with mysql://',
    );
  });

  it('never puts the password in an error message', () => {
    try {
      parseDatabaseUrl('mysql://u:top-secret@localhost/auth?nope=1');
      throw new Error('expected parseDatabaseUrl to throw');
    } catch (error) {
      expect((error as Error).message).not.toContain('top-secret');
    }
  });
});
