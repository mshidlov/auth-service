import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as jwt from 'jsonwebtoken';

// HS256 needs a key at least as long as its 256-bit output (RFC 7518, 3.2)
const MIN_JWT_SECRET_BYTES = 32;

// Services that verify access tokens themselves do not see revocation, so a
// revoked token keeps working there until it expires.
const MAX_JWT_LIFETIME_SECONDS = 60 * 60;

@Injectable()
export class AuthenticationConf {
  private readonly logger = new Logger(AuthenticationConf.name);

  google_redirect_url: string;
  sso_error_page_url: string;
  jwt_secret: string;
  jwt_expire_in: string;
  google_client_id: string;
  google_client_secret: string;
  sso_login_success_redirect_url: string;
  password_pepper?: string;

  constructor(configService: ConfigService) {
    this.logger.log(`loading authentication config: `);
    this.jwt_secret = configService.get('JWT_SECRET');
    this.logger.log(
      `            JWT_SECRET = ${this.hideSecretKey('JWT_SECRET', this.jwt_secret)}`,
    );
    if (Buffer.byteLength(this.jwt_secret) < MIN_JWT_SECRET_BYTES) {
      throw new Error(
        `JWT_SECRET must be at least ${MIN_JWT_SECRET_BYTES} bytes long`,
      );
    }
    this.jwt_expire_in = configService.get('JWT_EXPIRES_IN');
    const lifetime = this.jwtLifetimeSeconds(this.jwt_expire_in);
    this.logger.log(
      `            JWT_EXPIRES_IN = ${this.jwt_expire_in} (${lifetime} seconds)`,
    );
    if (!/[a-z]/i.test(this.jwt_expire_in)) {
      this.logger.warn(
        `JWT_EXPIRES_IN has no unit, so it is read as milliseconds (${lifetime} seconds): use a unit, such as 15m`,
      );
    }
    if (lifetime > MAX_JWT_LIFETIME_SECONDS) {
      this.logger.warn(
        `JWT_EXPIRES_IN is above the recommended maximum of ${MAX_JWT_LIFETIME_SECONDS} seconds: services that verify access tokens themselves accept a revoked token until it expires`,
      );
    }
    this.google_client_id = configService.get('GOOGLE_CLIENT_ID');
    this.logger.log(`            GOOGLE_CLIENT_ID = ${this.google_client_id}`);
    this.google_client_secret = configService.get('GOOGLE_CLIENT_SECRET');
    this.logger.log(
      `            GOOGLE_CLIENT_SECRET = ${this.hideSecretKey('GOOGLE_CLIENT_SECRET', this.google_client_secret)}`,
    );
    this.google_redirect_url = configService.get('GOOGLE_REDIRECT_URL');
    this.logger.log(
      `            SSO_REDIRECT_URL = ${this.google_redirect_url}`,
    );
    this.sso_error_page_url = configService.get('SSO_ERROR_PAGE_URL');
    this.logger.log(
      `            SSO_ERROR_PAGE_URL = ${this.sso_error_page_url}`,
    );
    this.sso_login_success_redirect_url = configService.get(
      'SSO_LOGIN_SUCCESS_REDIRECT_URL',
    );
    this.logger.log(
      `            SSO_LOGIN_SUCCESS_REDIRECT_URL = ${this.sso_login_success_redirect_url}`,
    );
    this.password_pepper = configService.get('PASSWORD_PEPPER');
    this.logger.log(
      `            PASSWORD_PEPPER = ${this.password_pepper ? '*****' : 'not set'}`,
    );
  }

  /** Signs a throwaway token, so the value is read exactly as for real ones. */
  private jwtLifetimeSeconds(expiresIn: string | undefined): number {
    if (!expiresIn) {
      throw new Error('JWT_EXPIRES_IN is not set');
    }
    const issuedAt = 1;
    let expiresAt: number;
    try {
      const token = jwt.sign({ iat: issuedAt }, this.jwt_secret, {
        expiresIn: expiresIn as jwt.SignOptions['expiresIn'],
      });
      expiresAt = (jwt.decode(token) as jwt.JwtPayload).exp;
    } catch (error) {
      throw new Error(
        `Cannot sign a token with JWT_EXPIRES_IN, which must be a time span such as 15m or 1h, got ${JSON.stringify(expiresIn)}: ${(error as Error).message}`,
      );
    }
    const lifetime = expiresAt - issuedAt;
    if (lifetime < 1) {
      throw new Error(
        `JWT_EXPIRES_IN must be at least 1 second, got ${JSON.stringify(expiresIn)} (a number without a unit is milliseconds)`,
      );
    }
    return lifetime;
  }

  private hideSecretKey(name: string, secretKey: string | undefined): string {
    if (secretKey === undefined) {
      throw new Error(`${name} is not set`);
    }
    // Fixed length, so the log reveals neither the value nor its size.
    return '*****';
  }
}
