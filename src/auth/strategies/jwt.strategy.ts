import { Strategy, ExtractJwt } from 'passport-jwt';
import { PassportStrategy } from '@nestjs/passport';
import { Request } from 'express';
import { Injectable } from '@nestjs/common';
import { parseAccessTokenPayload } from '../access-token-payload';
import { JwtPayloadDto } from '../entities';
import { ACCESS_TOKEN_COOKIE } from '../token-cookies';
import { TOKEN_ALGORITHM, TOKEN_ISSUER, TokenPurpose } from '../token-purpose';

@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy) {
  constructor() {
    super({
      jwtFromRequest: ExtractJwt.fromExtractors([
        JwtStrategy.fromCookieAsToken,
        ExtractJwt.fromAuthHeaderAsBearerToken(),
      ]),
      ignoreExpiration: false,
      secretOrKey: process.env.JWT_SECRET,
      algorithms: [TOKEN_ALGORITHM],
      issuer: TOKEN_ISSUER,
      audience: TokenPurpose.ACCESS,
    });
  }

  private static readonly fromCookieAsToken = (
    req: Request,
  ): string | undefined => {
    return req?.cookies?.[ACCESS_TOKEN_COOKIE];
  };

  async validate(payload: unknown): Promise<JwtPayloadDto> {
    return parseAccessTokenPayload(payload);
  }
}
