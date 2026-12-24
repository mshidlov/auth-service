import type { RequestHandler } from 'express';
import helmet from 'helmet';

/**
 * The response headers that tell a browser how to treat what this service
 * sends. Helmet's defaults (nosniff, no framing by other sites, a content
 * security policy, no X-Powered-By), except where they reach beyond it:
 *
 * - Strict-Transport-Security leaves out includeSubDomains. With GLOBAL_PREFIX
 *   the service can share a host with other applications, and browsers would
 *   refuse plain HTTP on every subdomain of that host for a year.
 * - No Cross-Origin-Opener-Policy. It cuts a window off from the one that
 *   opened it, also when it is on a redirect, so a front end that opens the
 *   Google login in a popup would never hear from it again.
 * - The policy does not upgrade insecure requests. HSTS does that where the
 *   service is on HTTPS; elsewhere it only breaks Swagger UI on
 *   http://localhost in Safari.
 *
 * Nothing this service answers may be stored: it is tokens, personal data, or
 * an error about them. A route can still set its own Cache-Control.
 */
export function securityHeaders(): RequestHandler {
  const setHeaders = helmet({
    contentSecurityPolicy: {
      directives: { upgradeInsecureRequests: null },
    },
    crossOriginOpenerPolicy: false,
    strictTransportSecurity: { includeSubDomains: false },
  });

  return (req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    setHeaders(req, res, next);
  };
}
