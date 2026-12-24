import {
  ExecutionContext,
  Logger,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Reflector } from '@nestjs/core';
import { AuthGuard } from '@nestjs/passport';
import { inspect } from 'node:util';
import { AuthenticationConf } from './authentication.conf';
import { AuthenticationController } from './authentication.controller';
import { AuthenticationRepository } from './authentication.repository';
import { AuthenticationService } from './authentication.service';
import { JwtGuard } from './guards/jwt.guard';
import { TokenService } from './token.service';
import { Prisma } from '../generated/prisma/client';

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
        get: (name: string) => ({ JWT_EXPIRES_IN: '15m', ...values })[name],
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

        await subject[action](credentials, response);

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

        await expect(subject[action](credentials, response)).rejects.toThrow(
          'denied',
        );

        expect(output()).toContain('failed');
        expect(output()).not.toContain(credentials.username);
      },
    );

    describe('a failed Google sign-in', () => {
      const profile = {
        id: 'google-id-1',
        username: 'jane@gmail.test',
        email: 'jane@gmail.test',
        firstName: 'Jane',
        lastName: 'Roe',
        verified: true,
      };
      const failWith = async (error: Error) => {
        const redirect = jest.fn();
        const subject = new AuthenticationController(
          {
            sso_error_page_url: 'https://app.test/error',
          } as AuthenticationConf,
          {
            sso: () => Promise.reject(error),
          } as unknown as AuthenticationService,
        );
        await subject.googleAuthRedirect(profile, { redirect });
        expect(redirect).toHaveBeenCalledTimes(1);
        // Unlike JSON.stringify, inspect also shows the message and stack of an error
        return inspect(logged, { depth: null });
      };

      it('logs the Google id and the reason, not the email', async () => {
        const text = await failWith(
          new UnauthorizedException('Email is already taken.'),
        );

        expect(text).toContain('google-id-1');
        expect(text).toContain('Email is already taken.');
        expect(text).not.toContain('jane@gmail.test');
      });

      it('logs no profile data that a database error quotes', async () => {
        const originalMessage =
          "Duplicate entry 'jane@gmail.test' for key 'user.user_username_key'";
        const text = await failWith(
          new Prisma.PrismaClientKnownRequestError(
            `Invalid create() invocation: { firstName: "Jane" }\n${originalMessage}`,
            {
              code: 'P2002',
              clientVersion: '7',
              meta: {
                modelName: 'user',
                driverAdapterError: {
                  cause: {
                    originalCode: '1062',
                    originalMessage,
                    constraint: { index: 'user_username_key' },
                  },
                },
              },
            },
          ),
        );

        expect(text).toContain('PrismaClientKnownRequestError');
        expect(text).toContain('P2002');
        expect(text).toContain('1062');
        expect(text).toContain('user_username_key');
        expect(text).toContain('authentication.logging.spec.ts');
        expect(text).not.toContain('jane@gmail.test');
        expect(text).not.toContain('Jane');
      });
    });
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
      service.logout('access', 'refresh-token-value'),
    ).rejects.toThrow('token mismatch');

    expect(output()).toContain('User 7 failed logout');
    expect(output()).toContain('token mismatch');
    expect(output()).not.toContain('refresh-token-value');
  });

  it('a failed logout does not log what a database error quotes', async () => {
    const service = new AuthenticationService(
      null,
      {
        decode: async () => ({
          payload: { id: 7, account: 1, roles: [], permissions: [] },
        }),
      } as unknown as TokenService,
      {
        deleteRefreshToken: async () => {
          throw new Prisma.PrismaClientKnownRequestError(
            'Invalid findFirst() invocation: { token: "refresh-token-value" }',
            { code: 'P2010', clientVersion: '7' },
          );
        },
      } as unknown as AuthenticationRepository,
    );

    await expect(
      service.logout('access', 'refresh-token-value'),
    ).rejects.toThrow('invocation');

    expect(output()).toContain('User 7 failed logout');
    expect(output()).toContain('P2010');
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
