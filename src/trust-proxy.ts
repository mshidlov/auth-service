import { isIP } from 'node:net';
import { Logger } from '@nestjs/common';
import type { NextFunction, Request, RequestHandler, Response } from 'express';

const MAX_HOPS = 10;

// The widest private ranges, 10.0.0.0/8 and fc00::/7, still fit
const PREFIX_LIMITS = { 4: [8, 32], 6: [7, 128] };

function isAddressOrSubnet(entry: string): boolean {
  const [address, prefix, ...rest] = entry.split('/');
  const version = isIP(address);
  if (!version || rest.length > 0) {
    return false;
  }
  if (prefix === undefined) {
    return true;
  }
  const [min, max] = PREFIX_LIMITS[version as 4 | 6];
  // A subnet of IPv4 addresses in IPv6 notation would bypass the IPv4 limit.
  return (
    /^[1-9]\d*$/.test(prefix) &&
    Number(prefix) >= min &&
    Number(prefix) <= max &&
    !/^[0:]*:ffff:/i.test(address)
  );
}

/**
 * Turns the TRUST_PROXY environment variable into Express's `trust proxy`
 * setting, which decides whether `req.ip` is taken from X-Forwarded-For.
 *
 * Unset trusts nothing. Trusting every hop is refused, because clients could
 * then choose the address that ends up in the logs.
 */
export function parseTrustProxy(
  value: string | undefined,
): false | number | string[] {
  const entries = (value ?? '')
    .split(',')
    .map((entry) => entry.trim())
    .filter(Boolean);

  if (entries.length === 0) {
    return false;
  }
  if (entries.length === 1 && /^\d+$/.test(entries[0])) {
    const hops = Number(entries[0]);
    if (hops >= 1 && hops <= MAX_HOPS) {
      return hops;
    }
  } else if (entries.every(isAddressOrSubnet)) {
    return entries;
  }
  throw new Error(
    `TRUST_PROXY "${value}" is not valid, expected a number of proxies (1-${MAX_HOPS}) or a comma-separated list of IP addresses and subnets (at least /${PREFIX_LIMITS[4][0]} for IPv4, /${PREFIX_LIMITS[6][0]} for IPv6)`,
  );
}

/**
 * Logs one warning when a request seems to have come through a proxy while none
 * is trusted: all clients then share the proxy's address and its rate limits.
 */
export function warnAboutUntrustedProxy(
  trustProxy: ReturnType<typeof parseTrustProxy>,
): RequestHandler {
  const logger = new Logger('TrustProxy');
  let done = trustProxy !== false;

  return (request: Request, _response: Response, next: NextFunction) => {
    if (!done && request.headers['x-forwarded-for'] !== undefined) {
      done = true;
      logger.warn(
        'A request carries X-Forwarded-For, but TRUST_PROXY is not set. Behind a proxy, all clients count as one address and are rate limited together.',
      );
    }
    next();
  };
}
