import type {
  CorsOptions,
  CorsOptionsDelegate,
} from '@nestjs/common/interfaces/external/cors-options.interface';
import type { Request } from 'express';

// Without this, scripts of other origins cannot read the header of a 429
const EXPOSED_HEADERS = ['Retry-After'];

const ORIGIN_PATTERN = /^[a-z][a-z0-9+.-]*:\/\/[^\s/?#@*]+$/i;

/**
 * Browsers compare origins as exact strings, so an entry that can never match
 * (a path, a missing scheme, a wildcard host) is rejected instead of ignored.
 */
function normalizeOrigin(entry: string): string {
  const candidate = entry.replace(/\/$/, '');
  if (!ORIGIN_PATTERN.test(candidate) || !URL.canParse(candidate)) {
    throw new Error(
      `CORS_ORIGIN entry "${entry}" is not a valid origin, expected scheme://host[:port]`,
    );
  }
  // URL reports the origin of non-http(s) schemes (e.g. capacitor://) as "null".
  const { origin } = new URL(candidate);
  return origin === 'null' ? candidate : origin;
}

/** The origins listed in CORS_ORIGIN; none if it is unset or `*`. */
export function parseAllowedOrigins(corsOrigin: string | undefined): string[] {
  const entries = (corsOrigin ?? '')
    .split(',')
    .map((entry) => entry.trim())
    .filter(Boolean);
  return entries.every((entry) => entry === '*')
    ? []
    : entries.map(normalizeOrigin);
}

/**
 * Builds the CORS configuration from the CORS_ORIGIN environment variable.
 *
 * Credentials are only ever allowed for origins on an explicit list. Without a
 * list any origin may call the API, but without credentials, and production
 * refuses to start.
 */
export function createCorsOptions(
  corsOrigin: string | undefined,
  nodeEnv: string | undefined,
): CorsOptions | CorsOptionsDelegate<Request> {
  const allowedOrigins = parseAllowedOrigins(corsOrigin);

  if (allowedOrigins.length === 0) {
    if (nodeEnv === 'production') {
      throw new Error(
        'CORS_ORIGIN must list the allowed origins when NODE_ENV is "production"',
      );
    }
    return {
      origin: '*',
      credentials: false,
      exposedHeaders: EXPOSED_HEADERS,
    };
  }

  // A delegate, because static options would send
  // Access-Control-Allow-Credentials to origins that are not on the list too.
  return (request, callback) =>
    callback(null, {
      origin: allowedOrigins,
      credentials: allowedOrigins.includes(request.headers.origin),
      exposedHeaders: EXPOSED_HEADERS,
    });
}
