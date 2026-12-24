import { applyDecorators, SetMetadata, UseInterceptors } from '@nestjs/common';
import { ApiTooManyRequestsResponse } from '@nestjs/swagger';
import { RateLimitInterceptor } from './rate-limit.interceptor';
import { RATE_LIMITED_ROUTE, RateLimitedRoute } from './rate-limited-route';

/** Answers 429 once the limits of this route in RateLimitConfig are used up. */
export const RateLimited = (route: RateLimitedRoute) =>
  applyDecorators(
    SetMetadata(RATE_LIMITED_ROUTE, route),
    UseInterceptors(RateLimitInterceptor),
    ApiTooManyRequestsResponse({
      description: 'Too many requests. The response does not say which limit.',
      headers: {
        'Retry-After': {
          description: 'Seconds to wait before trying again',
          schema: { type: 'integer' },
        },
      },
    }),
  );
