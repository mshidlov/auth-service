import {
  ExecutionContext,
  Logger,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Reflector } from '@nestjs/core';
import { AuthGuard } from '@nestjs/passport';
import { AuthenticationConf } from './authentication.conf';
import { AuthenticationController } from './authentication.controller';
import { AuthenticationService } from './authentication.service';
import { JwtGuard } from './guards/jwt.guard';

describe('authentication logging', () => {
  let logged: unknown[][];

  beforeEach(() => {
    logged = [];
    const capture = (...args: unknown[]) => {
      logged.push(args);
    };
    jest.spyOn(Logger.prototype, 'log').mockImplementation(capture);
    jest.spyOn(Logger.prototype, 'error').mockImplementation(capture);
    jest.spyOn(console, 'dir').mockImplementation(capture);
    jest.spyOn(console, 'log').mockImplementation(capture);
  });

  afterEach(() => jest.restoreAllMocks());

  const output = () => JSON.stringify(logged);

  describe('AuthenticationConf', () => {
    const conf = (values: Record<string, string>) =>
      new AuthenticationConf({
        get: (name: string) => values[name],
      } as unknown as ConfigService);

    it('logs no part of the secrets', () => {
      const result = conf({
        JWT_SECRET: 'jwt-secret-value-of-at-least-32-bytes',
        GOOGLE_CLIENT_SECRET: 'google-secret-value',
      });

      expect(result.jwt_secret).toBe('jwt-secret-value-of-at-least-32-bytes');
      expect(output()).toContain('JWT_SECRET = *****"');
      expect(output()).toContain('GOOGLE_CLIENT_SECRET = *****"');
      expect(output()).not.toContain('jwt');
      expect(output()).not.toContain('goo');
    });

    it.each(['JWT_SECRET', 'GOOGLE_CLIENT_SECRET'])(
      'still fails when %s is unset',
      (name) => {
        const values = {
          JWT_SECRET: 'a'.repeat(32),
          GOOGLE_CLIENT_SECRET: 'b',
        };
        delete values[name];
        expect(() => conf(values)).toThrow(`${name} is not set`);
      },
    );

    it('fails when JWT_SECRET is shorter than 32 bytes', () => {
      expect(() =>
        conf({ JWT_SECRET: 'a'.repeat(31), GOOGLE_CLIENT_SECRET: 'b' }),
      ).toThrow('JWT_SECRET must be at least 32 bytes long');
    });
  });

  describe('AuthenticationController', () => {
    const credentials = { username: 'typed-a-password', password: 'hunter2' };
    const response = { cookie: jest.fn() } as any;
    const controller = (service: object) =>
      new AuthenticationController(null, service as AuthenticationService);

    it.each(['login', 'signup'] as const)(
      '%s logs the user id on success, not the submitted username',
      async (action) => {
        const result = {
          access_token: 'a',
          refresh_token: 'r',
          user: { id: 7 },
        };
        const subject = controller({ [action]: async () => result });

        await subject[action](credentials as any, response);

        expect(output()).toContain('successful for user 7');
        expect(output()).not.toContain(credentials.username);
      },
    );

    it.each(['login', 'signup'] as const)(
      '%s does not log the submitted username on failure',
      async (action) => {
        const subject = controller({
          [action]: async () => {
            throw new UnauthorizedException('denied');
          },
        });

        await expect(
          subject[action](credentials as any, response),
        ).rejects.toThrow('denied');

        expect(output()).toContain('failed');
        expect(output()).not.toContain(credentials.username);
      },
    );
  });

  it('a failed logout does not log the refresh token', async () => {
    const service = new AuthenticationService(
      null,
      {
        decode: async () => ({
          payload: { id: 7, account: 1, roles: [], permissions: [] },
        }),
      } as any,
      {
        deleteRefreshToken: async () => {
          throw new UnauthorizedException('token mismatch');
        },
      } as any,
    );

    await expect(
      service.logout('access', 'refresh-token-value', 7),
    ).rejects.toThrow('token mismatch');

    expect(output()).toContain('User 7 failed logout');
    expect(output()).toContain('token mismatch');
    expect(output()).not.toContain('refresh-token-value');
  });

  it('JwtGuard does not print the token payload', async () => {
    jest
      .spyOn(AuthGuard('jwt').prototype, 'canActivate')
      .mockResolvedValue(true);
    const context = {
      getHandler: () => () => undefined,
      switchToHttp: () => ({
        getRequest: () => ({ user: { id: 7, permissions: [] } }),
      }),
    } as unknown as ExecutionContext;

    await expect(
      new JwtGuard(new Reflector()).canActivate(context),
    ).resolves.toBe(true);
    expect(logged).toEqual([]);
  });
});
