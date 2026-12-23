export const TOKEN_ISSUER = 'auth-service';
export const TOKEN_ALGORITHM = 'HS256';

/**
 * What a token may be used for. The value is the token's `aud` claim, so a
 * token signed for one purpose does not verify for another.
 */
export enum TokenPurpose {
  ACCESS = 'auth-service:access',
  EMAIL_VERIFICATION = 'auth-service:email-verification',
  PASSWORD_RESET = 'auth-service:password-reset',
}
