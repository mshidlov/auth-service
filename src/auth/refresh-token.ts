import { createHash, randomBytes } from 'node:crypto';

/** How long a session lasts without a refresh. The token cookies live equally long. */
export const REFRESH_TOKEN_LIFETIME_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * How long a used refresh token still works. Browser tabs can refresh at the same
 * time, and a client whose response got lost tries again: neither is a theft.
 */
export const REFRESH_TOKEN_REUSE_GRACE_MS = 10 * 1000;

export function generateRefreshToken(): string {
  return randomBytes(32).toString('hex');
}

/** The database stores this instead of the token. The token is random, so no salt is needed. */
export function hashRefreshToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

export function refreshTokenExpiry(): Date {
  return new Date(Date.now() + REFRESH_TOKEN_LIFETIME_MS);
}
