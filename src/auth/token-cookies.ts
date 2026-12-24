import type { CookieOptions, Request, Response } from 'express';
import { REFRESH_TOKEN_LIFETIME_MS } from './refresh-token';

// The __Host- prefix stops sibling subdomains from planting their own cookies
export const ACCESS_TOKEN_COOKIE = '__Host-access_token';
export const REFRESH_TOKEN_COOKIE = '__Host-refresh_token';

const COOKIE_OPTIONS: CookieOptions = {
  httpOnly: true,
  secure: true,
  sameSite: 'lax',
  path: '/',
};
/**
 * Every refresh starts this period again. Both cookies share it, because a
 * refresh needs the old access token as well, also after that one expired.
 */
const MAX_AGE_MS = REFRESH_TOKEN_LIFETIME_MS;

export interface TokenPair {
  access_token: string;
  refresh_token: string;
}

/** Whether the browser sent a token cookie at all, usable or not. */
export function hasTokenCookie(req: Request): boolean {
  const cookies = req.cookies as Record<string, unknown>;
  return (
    cookies[ACCESS_TOKEN_COOKIE] !== undefined ||
    cookies[REFRESH_TOKEN_COOKIE] !== undefined
  );
}

/** The token cookies, if both are usable. cookie-parser can also produce values that are not strings. */
export function readTokenCookies(req: Request): TokenPair | undefined {
  const cookies = req.cookies as Record<string, unknown>;
  const access_token = cookies[ACCESS_TOKEN_COOKIE];
  const refresh_token = cookies[REFRESH_TOKEN_COOKIE];
  if (
    typeof access_token !== 'string' ||
    typeof refresh_token !== 'string' ||
    !access_token ||
    !refresh_token
  ) {
    return undefined;
  }
  return { access_token, refresh_token };
}

export function setTokenCookies(res: Response, tokens: TokenPair): void {
  const options = { ...COOKIE_OPTIONS, maxAge: MAX_AGE_MS };
  res.cookie(ACCESS_TOKEN_COOKIE, tokens.access_token, options);
  res.cookie(REFRESH_TOKEN_COOKIE, tokens.refresh_token, options);
}

/** Browsers ignore a __Host- cookie without these attributes, also when it only deletes one. */
export function clearTokenCookies(res: Response): void {
  res.clearCookie(ACCESS_TOKEN_COOKIE, COOKIE_OPTIONS);
  res.clearCookie(REFRESH_TOKEN_COOKIE, COOKIE_OPTIONS);
}
