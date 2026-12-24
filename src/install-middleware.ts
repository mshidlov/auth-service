import type { NestExpressApplication } from '@nestjs/platform-express';
import cookieParser from 'cookie-parser';
import type { createCorsOptions } from './cors-options';
import { csrfProtection } from './csrf-protection';
import { requestContext } from './logging/request-context';
import { securityHeaders } from './security-headers';
import type { parseTrustProxy } from './trust-proxy';

/**
 * The request context and the security headers come first, so that requests
 * answered by a later middleware (a CORS preflight, a malformed body) have an
 * id and those headers as well.
 */
export function installMiddleware(
  app: NestExpressApplication,
  trustProxy: ReturnType<typeof parseTrustProxy>,
  corsOptions: ReturnType<typeof createCorsOptions>,
  allowedOrigins: string[],
): void {
  app.set('trust proxy', trustProxy);
  app.use(requestContext);
  app.use(securityHeaders());
  app.use(cookieParser());
  app.enableCors(corsOptions);
  app.use(csrfProtection(allowedOrigins));
}
