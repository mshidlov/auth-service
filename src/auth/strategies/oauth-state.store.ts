import { randomBytes } from 'node:crypto';
import { CookieOptions, Request } from 'express';

// The __Host- prefix stops sibling subdomains from planting their own cookie
export const OAUTH_STATE_COOKIE = '__Host-oauth_state';

const COOKIE_OPTIONS: CookieOptions = {
  httpOnly: true,
  secure: true,
  // Lax, not Strict: the provider returns through a cross-site navigation
  sameSite: 'lax',
  path: '/',
};
const MAX_AGE_MS = 10 * 60 * 1000;

type StoreCallback = (err: Error | null, state?: string) => void;
type VerifyCallback = (
  err: Error | null,
  verifier?: string | false,
  info?: { message: string },
) => void;

/**
 * Passport state store that binds an OAuth flow to the browser that started it.
 *
 * The state and the PKCE verifier live in a short-lived cookie, because the
 * service has no sessions. The cookie is not signed: a signature would not help,
 * since anyone can obtain a validly signed one by starting a flow. The browser
 * keeps one flow at a time, so starting a second one invalidates the first.
 *
 * passport-oauth2 picks the call signature from the number of declared
 * parameters, so keep them even when unused.
 */
export class OAuthStateStore {
  store(
    req: Request,
    verifier: string,
    _state: unknown,
    _meta: unknown,
    callback: StoreCallback,
  ): void {
    const state = randomBytes(32).toString('base64url');
    req.res.cookie(OAUTH_STATE_COOKIE, `${state}.${verifier}`, {
      ...COOKIE_OPTIONS,
      maxAge: MAX_AGE_MS,
    });
    callback(null, state);
  }

  verify(req: Request, providedState: unknown, callback: VerifyCallback): void {
    const cookie: unknown = req.cookies?.[OAUTH_STATE_COOKIE];
    req.res.clearCookie(OAUTH_STATE_COOKIE, COOKIE_OPTIONS);

    const [state, verifier] =
      typeof cookie === 'string' ? cookie.split('.') : [];
    if (!state || !verifier || state !== providedState) {
      callback(null, false, { message: 'Invalid OAuth state' });
      return;
    }
    callback(null, verifier);
  }
}
