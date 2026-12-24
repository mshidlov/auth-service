import { UnauthorizedException } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { IsInt, IsOptional, validateSync } from 'class-validator';
import { JwtPayloadDto } from './entities';

export class AccessTokenClaims extends JwtPayloadDto {
  /** `user.tokenVersion` when the token was signed. Tokens from before this claim existed lack it. */
  @IsOptional()
  @IsInt()
  version?: number;
}

/** Returns the claims of a verified access token, or throws a 401. */
export function parseAccessTokenPayload(payload: unknown): AccessTokenClaims {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    throw new UnauthorizedException('Invalid token provided.');
  }
  const claims = plainToInstance(AccessTokenClaims, payload);
  if (validateSync(claims).length > 0) {
    throw new UnauthorizedException('Invalid token provided.');
  }
  const { id, account, roles, permissions, version } = claims;
  // 0 is the version every user starts with, so older tokens work until the first logout
  return { id, account, roles, permissions, version: version ?? 0 };
}
