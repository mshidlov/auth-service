import { isIPv4 } from 'node:net';
import type { DatabaseConnectionConfig } from './database-url';

/**
 * Refuses, in production, a database connection that leaves the machine without
 * verified TLS (sslaccept=strict).
 *
 * Returns a warning to log when DATABASE_ALLOW_INSECURE let such a connection
 * through, undefined otherwise.
 */
export function checkDatabaseTls(
  config: DatabaseConnectionConfig,
  nodeEnv: string | undefined,
  allowInsecure: string | undefined,
): string | undefined {
  if (
    nodeEnv !== 'production' ||
    config.ssl?.rejectUnauthorized ||
    staysOnThisMachine(config)
  ) {
    return undefined;
  }
  if (allowInsecure === 'true') {
    return (
      'DATABASE_ALLOW_INSECURE is set: the database connection does not use ' +
      'verified TLS, so the network between the service and the database must be trusted'
    );
  }
  throw new Error(
    'DATABASE_URL must use verified TLS when NODE_ENV is "production": add ' +
      'sslaccept=strict to its query parameters (and sslcert=<path> for a private CA), ' +
      'or set DATABASE_ALLOW_INSECURE=true if the network to the database is trusted',
  );
}

function staysOnThisMachine({
  host,
  socketPath,
}: DatabaseConnectionConfig): boolean {
  // The driver ignores an empty socket path and connects to the host.
  return (
    Boolean(socketPath) ||
    host.toLowerCase() === 'localhost' ||
    host === '::1' ||
    (isIPv4(host) && host.startsWith('127.'))
  );
}
