import { Strategy, ExtractJwt } from 'passport-jwt';
import { PassportStrategy } from '@nestjs/passport';
import { Request } from 'express';
import { Injectable, UnauthorizedException } from '@nestjs/common';
import { parseAccessTokenPayload } from '../access-token-payload';
import { AuthenticationRepository } from '../authentication.repository';
import { JwtPayloadDto } from '../entities';
import { ACCESS_TOKEN_COOKIE } from '../token-cookies';
import { TOKEN_ALGORITHM, TOKEN_ISSUER, TokenPurpose } from '../token-purpose';

@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy) {
  constructor(
    private readonly authenticationRepository: AuthenticationRepository,
  ) {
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

  /** Runs on every guarded request, so a logout, block or delete takes effect at once. */
  async validate(payload: unknown): Promise<JwtPayloadDto> {
    const { version, ...jwtPayload } = parseAccessTokenPayload(payload);
    const user = await this.authenticationRepository.getTokenStatus(
      jwtPayload.id,
    );
    if (!user || user.isBlocked || user.tokenVersion !== version) {
      throw new UnauthorizedException('Invalid token provided.');
    }
    return jwtPayload;
  }
}
