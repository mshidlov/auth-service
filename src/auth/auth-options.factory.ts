import { AuthOptions } from './entities/auth-options.dto';

// OWASP minimum for PBKDF2-HMAC-SHA512
export const PBKDF2_ITERATIONS = 210_000;

export const createAuthOptions = (pepper?: string): AuthOptions => ({
  saltLength: 64,
  hashLength: 64,
  iterations: PBKDF2_ITERATIONS,
  bcryptCost: 12,
  digest: 'sha512',
  algorithm: 'pbkdf2',
  pepper: pepper || '',
});
