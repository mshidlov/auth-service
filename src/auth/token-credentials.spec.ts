import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import cookieParser from 'cookie-parser';
import request from 'supertest';
import type { App } from 'supertest/types';
import { PrismaService } from '../data-access';
import { AuthenticationConf } from './authentication.conf';
import { AuthenticationController } from './authentication.controller';
import { AuthenticationRepository } from './authentication.repository';
import { AuthenticationService } from './authentication.service';
import { AuthUtils } from './auth.util';
import { TokenPurpose } from './token-purpose';
import { TokenService } from './token.service';

const USER_ID = 7;
const REFRESH_TOKEN = 'stored-refresh-token';

describe('token credentials', () => {
  const row = { id: 1n, userId: BigInt(USER_ID), token: REFRESH_TOKEN };
  type Where = { userId: unknown; token?: string | { equals?: unknown } };
  // Like Prisma, does not compare a filter that is not a plain value
  const findFirst = jest.fn(async ({ where }: { where: Where }) => {
    const token =
      typeof where.token === 'object'
        ? (where.token.equals ?? where.token)
        : where.token;
    return where.userId == row.userId &&
      (typeof token !== 'string' || token === row.token)
      ? row
      : null;
  });
  const deleteRow = jest.fn(async () => row);
  const refresh_token = { findFirst, delete: deleteRow };
  let app: INestApplication<App>;
  let accessToken: string;

  const get = (path: string, headers: Record<string, string>) =>
    request(app.getHttpServer()).get(path).set(headers);
  const cookies = (access: string, refresh: string) => ({
    Cookie: `access_token=${access}; refresh_token=${refresh}`,
  });
  const headers = (refresh: string) => ({
    Authorization: `Bearer ${accessToken}`,
    'x-refresh-token': refresh,
  });

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      controllers: [AuthenticationController],
      providers: [
        AuthenticationService,
        AuthenticationRepository,
        TokenService,
        { provide: AuthUtils, useValue: {} },
        {
          provide: AuthenticationConf,
          useValue: { jwt_secret: 'unit-test-secret', jwt_expire_in: '1h' },
        },
        {
          provide: PrismaService,
          useValue: {
            refresh_token,
            $transaction: (run: (connection: object) => unknown) =>
              run({ refresh_token }),
          },
        },
      ],
    }).compile();
    accessToken = await module
      .get(TokenService)
      .sign(
        { id: USER_ID, account: 10, roles: [], permissions: [] },
        TokenPurpose.ACCESS,
      );
    app = module.createNestApplication({ logger: false });
    app.use(cookieParser());
    await app.init();
  });

  afterAll(() => app?.close());

  beforeEach(() => jest.clearAllMocks());

  // cookie-parser turns these into something other than a string
  const nonStrings = [
    ['an object', 'j:{"some":"object"}'],
    ['an array', 'j:["value"]'],
    ['a number', 'j:1'],
  ];

  describe('GET /refresh', () => {
    it.each(nonStrings)(
      'rejects a refresh token cookie that is %s',
      async (_name, value) => {
        const res = await get('/refresh', cookies(accessToken, value));

        expect(res.status).toBe(401);
        expect(res.headers['set-cookie']).toBeUndefined();
        expect(findFirst).not.toHaveBeenCalled();
      },
    );

    it.each(nonStrings)(
      'rejects an access token cookie that is %s',
      async (_name, value) => {
        await get('/refresh', cookies(value, REFRESH_TOKEN)).expect(401);
        expect(findFirst).not.toHaveBeenCalled();
      },
    );

    it('accepts valid cookies', async () => {
      const res = await get(
        '/refresh',
        cookies(accessToken, REFRESH_TOKEN),
      ).expect(200);
      expect(res.body).toMatchObject({ refresh_token: REFRESH_TOKEN });
    });

    it('accepts valid headers, also next to unusable cookies', async () => {
      await get('/refresh', headers(REFRESH_TOKEN)).expect(200);
      await get('/refresh', {
        ...headers(REFRESH_TOKEN),
        ...cookies(accessToken, nonStrings[0][1]),
      }).expect(200);
    });

    it('rejects a wrong refresh token', async () => {
      await get('/refresh', cookies(accessToken, 'wrong')).expect(401);
      await get('/refresh', headers('wrong')).expect(401);
      await get('/refresh', headers(nonStrings[0][1])).expect(401);
    });
  });

  describe('GET /logout/:userId', () => {
    const path = `/logout/${USER_ID}`;

    it.each(nonStrings)(
      'treats a token cookie that is %s as missing',
      async (_name, value) => {
        for (const pair of [
          cookies(accessToken, value),
          cookies(value, REFRESH_TOKEN),
        ]) {
          const res = await get(path, pair);

          expect(res.status).toBe(200);
          expect(res.headers['set-cookie']).toBeUndefined();
        }
        expect(findFirst).not.toHaveBeenCalled();
        expect(deleteRow).not.toHaveBeenCalled();
      },
    );

    it('logs out with valid cookies', async () => {
      const res = await get(path, cookies(accessToken, REFRESH_TOKEN));

      expect(res.status).toBe(200);
      expect(String(res.headers['set-cookie'])).toContain('refresh_token=;');
      expect(deleteRow).toHaveBeenCalledWith({ where: { id: row.id } });
    });

    it('rejects a wrong refresh token', async () => {
      await get(path, cookies(accessToken, 'wrong')).expect(401);
      expect(deleteRow).not.toHaveBeenCalled();
    });
  });

  describe('AuthenticationRepository', () => {
    it.each([
      ['an object', { some: 'object' }],
      ['undefined', undefined],
    ])('does not query with a token that is %s', async (_name, value) => {
      const repository = app.get(AuthenticationRepository);
      const token = value as unknown as string;

      for (const call of [
        async () => repository.getRefreshToken(USER_ID, token),
        async () => repository.deleteRefreshToken(USER_ID, token),
      ]) {
        await expect(call()).rejects.toMatchObject({ status: 401 });
      }
      expect(findFirst).not.toHaveBeenCalled();
      expect(deleteRow).not.toHaveBeenCalled();
    });
  });
});
