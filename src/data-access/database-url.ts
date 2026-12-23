import { readFileSync } from 'node:fs';
import { isAbsolute, resolve } from 'node:path';
import * as tls from 'node:tls';

/**
 * Connection settings for the MariaDB driver behind `@prisma/adapter-mariadb`,
 * derived from a Prisma-style MySQL `DATABASE_URL`.
 */
export interface DatabaseConnectionConfig {
  host: string;
  port: number;
  user?: string;
  password?: string;
  database?: string;
  socketPath?: string;
  connectionLimit?: number;
  connectTimeout?: number;
  acquireTimeout?: number;
  socketTimeout?: number;
  allowPublicKeyRetrieval: boolean;
  ssl?: {
    rejectUnauthorized: boolean;
    ca?: Buffer | string[];
    checkServerIdentity?: typeof tls.checkServerIdentity;
    pfx?: Buffer;
    passphrase?: string;
  };
}

export interface ParsedDatabaseUrl {
  config: DatabaseConnectionConfig;
  /** The URL with the password (and `sslpassword`) replaced, safe to log. */
  masked: string;
}

export interface ParseDatabaseUrlOptions {
  /** Relative certificate paths are resolved against this directory (Prisma used the schema folder). */
  certificateBaseDir?: string;
  readFile?: (path: string) => Buffer;
}

const SSL_PARAMETERS = ['sslaccept', 'sslcert', 'sslidentity', 'sslpassword'];
const SUPPORTED_PARAMETERS = [
  'connection_limit',
  'connect_timeout',
  'pool_timeout',
  'socket_timeout',
  'socket',
  ...SSL_PARAMETERS,
];
const MASK = '*****';

/**
 * Parses `mysql://user:password@host:port/database?params`.
 *
 * The password is taken raw (not percent-decoded) and may contain `:` and `@`:
 * it runs from the first `:` of the user info to the last `@` before the host.
 * It still cannot contain `/`, `?` or `#`, which end the host part of a URL.
 *
 * Query parameters use Prisma's names. Unknown ones are rejected instead of
 * being silently dropped, so a setting such as TLS can never be lost quietly.
 */
export function parseDatabaseUrl(
  url: string | undefined,
  options: ParseDatabaseUrlOptions = {},
): ParsedDatabaseUrl {
  if (!url) {
    throw new Error('DATABASE_URL is not set');
  }
  const scheme = /^(mysql|mariadb):\/\//.exec(url);
  if (!scheme) {
    throw new Error('DATABASE_URL must start with mysql://');
  }

  const afterScheme = url.slice(scheme[0].length);
  const authorityEnd = afterScheme.search(/[/?#]/);
  const authority =
    authorityEnd === -1 ? afterScheme : afterScheme.slice(0, authorityEnd);
  const tail = authorityEnd === -1 ? '' : afterScheme.slice(authorityEnd);

  const lastAt = authority.lastIndexOf('@');
  const userInfo = lastAt === -1 ? '' : authority.slice(0, lastAt);
  const hostAndPort = lastAt === -1 ? authority : authority.slice(lastAt + 1);
  const firstColon = userInfo.indexOf(':');
  const rawUser = firstColon === -1 ? userInfo : userInfo.slice(0, firstColon);
  const password =
    firstColon === -1 ? undefined : userInfo.slice(firstColon + 1);

  let location: URL;
  try {
    location = new URL(`mysql://${hostAndPort}${tail}`);
  } catch {
    throw new Error('DATABASE_URL has an invalid host, port or path');
  }
  const params = location.searchParams;

  const unsupported = [...new Set(params.keys())].filter(
    (name) => !SUPPORTED_PARAMETERS.includes(name),
  );
  if (unsupported.length > 0) {
    throw new Error(
      `Unsupported DATABASE_URL parameter(s): ${unsupported.join(', ')}. ` +
        `Supported: ${SUPPORTED_PARAMETERS.join(', ')}`,
    );
  }

  const config: DatabaseConnectionConfig = {
    host: location.hostname.replace(/^\[|\]$/g, ''),
    port: location.port ? Number(location.port) : 3306,
    // MySQL 8 (caching_sha2_password) over a non-TLS connection needs this.
    allowPublicKeyRetrieval: true,
  };
  if (rawUser) {
    config.user = decode(rawUser);
  }
  if (password !== undefined) {
    config.password = password;
  }
  const database = decode(location.pathname.slice(1));
  if (database) {
    config.database = database;
  }
  if (params.has('socket')) {
    config.socketPath = params.get('socket');
  }

  const connectionLimit = positiveNumber(params, 'connection_limit');
  if (connectionLimit !== undefined) {
    config.connectionLimit = connectionLimit;
  }
  // Prisma expresses these in seconds, the driver in milliseconds.
  const connectTimeout = positiveNumber(params, 'connect_timeout');
  if (connectTimeout !== undefined) {
    config.connectTimeout = connectTimeout * 1000;
  }
  const poolTimeout = positiveNumber(params, 'pool_timeout');
  if (poolTimeout !== undefined) {
    config.acquireTimeout = poolTimeout * 1000;
  }
  const socketTimeout = positiveNumber(params, 'socket_timeout');
  if (socketTimeout !== undefined) {
    config.socketTimeout = socketTimeout * 1000;
  }

  // As in Prisma's own MySQL connector, any ssl* parameter turns TLS on.
  if (SSL_PARAMETERS.some((name) => params.has(name))) {
    const accept = params.get('sslaccept') ?? 'accept_invalid_certs';
    if (accept !== 'strict' && accept !== 'accept_invalid_certs') {
      throw new Error(
        `Unsupported sslaccept value "${accept}" in DATABASE_URL; use strict or accept_invalid_certs`,
      );
    }
    const readFile = options.readFile ?? ((path: string) => readFileSync(path));
    const baseDir =
      options.certificateBaseDir ?? resolve(process.cwd(), 'prisma');
    const toPath = (path: string) =>
      isAbsolute(path) ? path : resolve(baseDir, path);

    config.ssl = { rejectUnauthorized: accept === 'strict' };
    // Over TLS the driver sends the password inside the encrypted connection and
    // never needs the server's RSA key, so do not accept one.
    config.allowPublicKeyRetrieval = !config.ssl.rejectUnauthorized;
    if (params.get('sslcert')) {
      config.ssl.ca = readFile(toPath(params.get('sslcert')));
    }
    if (config.ssl.rejectUnauthorized) {
      // Without a CA list the driver can postpone the certificate check until
      // after login, so pass Node's default list explicitly.
      config.ssl.ca ??= tls.getCACertificates('default');
      // The driver does not tell Node which host it connects to; without this
      // the certificate of an IP address would be checked against "localhost".
      config.ssl.checkServerIdentity = (_name, cert) =>
        tls.checkServerIdentity(config.host, cert);
    }
    if (params.get('sslidentity')) {
      config.ssl.pfx = readFile(toPath(params.get('sslidentity')));
    }
    if (params.has('sslpassword')) {
      config.ssl.passphrase = params.get('sslpassword');
    }
  }

  const maskedTail = tail.replace(/([?&]sslpassword=)[^&#]*/g, `$1${MASK}`);
  const maskedUserInfo =
    lastAt === -1
      ? ''
      : `${rawUser}${password === undefined ? '' : `:${MASK}`}@`;
  const masked = `${scheme[0]}${maskedUserInfo}${hostAndPort}${maskedTail}`;

  return { config, masked };
}

function decode(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

function positiveNumber(
  params: URLSearchParams,
  name: string,
): number | undefined {
  if (!params.has(name)) {
    return undefined;
  }
  const value = Number(params.get(name));
  if (!Number.isFinite(value) || value <= 0) {
    throw new Error(
      `DATABASE_URL parameter ${name} must be a positive number, got "${params.get(name)}"`,
    );
  }
  return value;
}
