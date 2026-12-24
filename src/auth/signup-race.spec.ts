import { inspect } from 'node:util';
import { INestApplication, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { App } from 'supertest/types';
import { PrismaService } from '../data-access';
import { Prisma } from '../generated/prisma/client';
import { AuthUtils } from './auth.util';
import { AuthenticationConf } from './authentication.conf';
import { AuthenticationController } from './authentication.controller';
import { AuthenticationRepository } from './authentication.repository';
import { AuthenticationService } from './authentication.service';
import { TokenService } from './token.service';
import { RateLimitConfig } from '../rate-limit/rate-limit.config';
import {
  MemoryRateLimitStore,
  RATE_LIMIT_STORE,
} from '../rate-limit/rate-limit.store';

describe('signup when the insert violates a unique constraint', () => {
  const username = 'jane-the-user';
  const transaction = jest.fn();
  let app: INestApplication;
  let logged: unknown[][];

  const violation = (
    index: string,
    code = 'P2002',
  ): Prisma.PrismaClientKnownRequestError =>
    new Prisma.PrismaClientKnownRequestError('failed', {
      code,
      clientVersion: 'test',
      meta: {
        modelName: 'user',
        driverAdapterError: {
          cause: {
            originalMessage: `Duplicate entry '${username}' for key 'user.${index}'`,
            constraint: { index },
          },
        },
      },
    });

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      controllers: [AuthenticationController],
      providers: [
        AuthenticationService,
        ConfigService,
        RateLimitConfig,
        {
          provide: RATE_LIMIT_STORE,
          useFactory: () => new MemoryRateLimitStore(),
        },
        AuthenticationRepository,
        {
          provide: PrismaService,
          useValue: {
            // The username is still free when the service checks it
            user: { findUnique: (): Promise<null> => Promise.resolve(null) },
            $transaction: transaction,
          },
        },
        {
          provide: AuthUtils,
          useValue: { hashPassword: () => Promise.resolve({}) },
        },
        { provide: TokenService, useValue: {} },
        { provide: AuthenticationConf, useValue: {} },
      ],
    }).compile();
    app = module.createNestApplication();
    await app.init();
  });

  afterAll(() => app?.close());

  beforeEach(() => {
    logged = [];
    const capture = (...args: unknown[]): void => {
      logged.push(args);
    };
    jest.spyOn(Logger.prototype, 'log').mockImplementation(capture);
    jest.spyOn(Logger.prototype, 'error').mockImplementation(capture);
  });

  afterEach(() => jest.restoreAllMocks());

  it('answers 401 and does not log the username', async () => {
    transaction.mockRejectedValue(violation('user_username_key'));

    const response = await request(app.getHttpServer() as App)
      .post('/signup')
      .send({ username, password: 'long-enough-password' });

    expect(response.status).toBe(401);
    expect(response.body).toMatchObject({
      message: 'Username is already taken.',
    });
    const text = inspect(logged, { depth: null });
    expect(text).toContain('Signup failed');
    expect(text).not.toContain(username);
  });

  it.each([
    ['another constraint', violation('refresh_token_tokenHash_key')],
    ['another code', violation('user_username_key', 'P2003')],
    ['an unknown error', new Error('connection lost')],
  ])('rethrows %s', async (_name, error) => {
    transaction.mockRejectedValue(error);

    await expect(
      app
        .get(AuthenticationRepository)
        .createUserAccount(username, 'salt', 'hash', 1, '1'),
    ).rejects.toBe(error);
  });
});
