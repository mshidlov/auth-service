import {
  CallHandler,
  ExecutionContext,
  HttpException,
  HttpStatus,
  Inject,
  Injectable,
  Logger,
  NestInterceptor,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request, Response } from 'express';
import { lastValueFrom, Observable, of } from 'rxjs';
import { clientAddressKey } from './client-address';
import { RateLimitConfig } from './rate-limit.config';
import { RATE_LIMIT_STORE } from './rate-limit.store';
import type { RateLimit, RateLimitStore } from './rate-limit.store';
import { RATE_LIMITED_ROUTE, RateLimitedRoute } from './rate-limited-route';
import { usernameKey } from './username-key';

interface CountedHit {
  limit: RateLimit;
  key: string;
  window: string;
}

/**
 * Runs before the validation pipe, so the body can hold anything. Failed logins
 * are counted before the password is checked and taken back when the login does
 * not fail; counting them afterwards would let parallel requests pass the limit.
 */
@Injectable()
export class RateLimitInterceptor implements NestInterceptor {
  private readonly logger = new Logger(RateLimitInterceptor.name);

  constructor(
    private readonly reflector: Reflector,
    private readonly config: RateLimitConfig,
    @Inject(RATE_LIMIT_STORE) private readonly store: RateLimitStore,
  ) {}

  async intercept(
    context: ExecutionContext,
    next: CallHandler,
  ): Promise<Observable<unknown>> {
    const route = this.reflector.get<RateLimitedRoute>(
      RATE_LIMITED_ROUTE,
      context.getHandler(),
    );
    const request = context.switchToHttp().getRequest<Request>();
    const response = context.switchToHttp().getResponse<Response>();
    const address = clientAddressKey(request.ip);

    await this.count(this.addressLimit(route), address, response);
    if (route !== 'login') {
      return next.handle();
    }
    const body = request.body as { username?: unknown } | undefined;
    const name = usernameKey(body?.username);
    // Without a key the validation pipe rejects the request, so no login can fail
    return name === undefined
      ? next.handle()
      : this.limitFailures(name, address, response, next);
  }

  private addressLimit(route: RateLimitedRoute): RateLimit {
    switch (route) {
      case 'login':
        return this.config.loginPerAddress;
      case 'signup':
        return this.config.signupPerAddress;
      case 'refresh':
        return this.config.refreshPerAddress;
    }
  }

  private async limitFailures(
    name: string,
    address: string,
    response: Response,
    next: CallHandler,
  ): Promise<Observable<unknown>> {
    const fromAddress = await this.count(
      this.config.loginFailuresPerUsernameAndAddress,
      `${name} ${address}`,
      response,
    );
    let fromAnywhere: CountedHit;
    try {
      fromAnywhere = await this.count(
        this.config.loginFailuresPerUsername,
        name,
        response,
      );
    } catch (error) {
      await this.release(fromAddress);
      throw error;
    }

    let result: unknown;
    try {
      result = await lastValueFrom(next.handle());
    } catch (error) {
      if (!(error instanceof UnauthorizedException)) {
        await this.release(fromAddress);
        await this.release(fromAnywhere);
      }
      throw error;
    }
    await this.store.clear(fromAddress.limit, fromAddress.key);
    // Only this login is taken back: clearing the counter would give an
    // attacker new guesses whenever the owner logs in
    await this.release(fromAnywhere);
    return of(result);
  }

  private async count(
    limit: RateLimit,
    key: string,
    response: Response,
  ): Promise<CountedHit> {
    const { retryAfterMs, window } = await this.store.hit(limit, key);
    if (retryAfterMs > 0) {
      this.logger.warn(`Blocked by rate limit: ${limit.name}`);
      response.setHeader('Retry-After', Math.ceil(retryAfterMs / 1000));
      throw new HttpException(
        'Too many requests, please try again later.',
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
    return { limit, key, window };
  }

  private release({ limit, key, window }: CountedHit): Promise<void> {
    return this.store.release(limit, key, window);
  }
}
