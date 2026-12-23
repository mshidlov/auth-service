import {
  ForbiddenException,
  Logger,
  UnsupportedMediaTypeException,
} from '@nestjs/common';
import type { Request, RequestHandler } from 'express';
import { hasTokenCookie } from './auth/token-cookies';

const SAFE_METHODS = ['GET', 'HEAD', 'OPTIONS'];

function isOwnHost(origin: string, host: string | undefined): boolean {
  return URL.canParse(origin) && new URL(origin).host === host;
}

/**
 * Browsers set both headers and scripts cannot change them. A request without
 * either does not come from a browser, so nobody else's cookies are in it.
 */
function isTrustedSource(req: Request, allowedOrigins: string[]): boolean {
  const { origin, host } = req.headers;
  const site = req.headers['sec-fetch-site'];
  if (origin && allowedOrigins.includes(origin)) {
    return true;
  }
  if (site) {
    return site === 'same-origin' || site === 'none';
  }
  return !origin || isOwnHost(origin, host);
}

/** Some clients, such as axios on Node, name a form type on a POST without a body. */
function hasForeignBody(req: Request): boolean {
  return (
    !!req.headers['content-type'] &&
    req.headers['content-length'] !== '0' &&
    req.is('application/json') === false
  );
}

/**
 * Keeps other sites from acting with a signed-in user's cookies, and from
 * signing a browser in to an account of theirs.
 *
 * - Bodies must be JSON. Other sites can post forms and plain text without a
 *   CORS preflight, but not JSON.
 * - A request that changes state and carries a token cookie must come from this
 *   service's own origin or a listed one. SameSite alone lets sibling subdomains
 *   through. Clients that send their token in a header are not affected.
 */
export function csrfProtection(allowedOrigins: string[]): RequestHandler {
  const logger = new Logger('CsrfProtection');

  return (req, _res, next) => {
    if (hasForeignBody(req)) {
      next(new UnsupportedMediaTypeException('The body must be JSON'));
      return;
    }
    if (
      !SAFE_METHODS.includes(req.method) &&
      hasTokenCookie(req) &&
      !isTrustedSource(req, allowedOrigins)
    ) {
      logger.warn('Rejected a request from an origin that is not allowed');
      next(new ForbiddenException('Origin is not allowed'));
      return;
    }
    next();
  };
}
