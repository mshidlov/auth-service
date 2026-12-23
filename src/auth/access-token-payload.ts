import { UnauthorizedException } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { JwtPayloadDto } from './entities';

/** Returns the claims of a verified access token, or throws a 401. */
export function parseAccessTokenPayload(payload: unknown): JwtPayloadDto {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    throw new UnauthorizedException('Invalid token provided.');
  }
  const claims = plainToInstance(JwtPayloadDto, payload);
  if (validateSync(claims).length > 0) {
    throw new UnauthorizedException('Invalid token provided.');
  }
  const { id, account, roles, permissions } = claims;
  return { id, account, roles, permissions };
}
