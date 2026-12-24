import { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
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
import { hashRefreshToken } from './refresh-token';
import { TokenPurpose } from './token-purpose';
import { TokenService } from './token.service';
import { RateLimitConfig } from '../rate-limit/rate-limit.config';
import {
  MemoryRateLimitStore,
  RATE_LIMIT_STORE,
} from '../rate-limit/rate-limit.store';

const USER_ID = 7;
const REFRESH_TOKEN = 'stored-refresh-token';

describe('token credentials', () => {
  const row = {
    id: 1n,
    sessionId: 2n,
    tokenHash: hashRefreshToken(REFRESH_TOKEN),
    session: { user: { id: BigInt(USER_ID), accountId: 10n, tokenVersion: 4 } },
  };
  type Where = { tokenHash: string; session: { userId: bigint } };
  const findFirst = jest.fn(async ({ where }: { where: Where }) => {
    return where.session.userId === row.session.user.id &&
      where.tokenHash === row.tokenHash
      ? row
      : null;
  });
  const deleteSession = jest.fn(async () => ({ count: 1 }));
  const updateUser = jest.fn(async () => ({ count: 1 }));
  const client = {
    user: {
      findUnique: async () => ({ userRole: [] }),
      updateMany: updateUser,
    },
    refresh_token: {
      findFirst,
      findUnique: async () => ({ ...row, usedAt: null }),
      update: jest.fn(),
      create: jest.fn(),
      deleteMany: jest.fn(),
    },
    refresh_session: {
      updateMany: async () => ({ count: 1 }),
      deleteMany: deleteSession,
    },
  };
  let app: INestApplication<App>;
  let accessToken: string;

  const post = (path: string, headers: Record<string, string>) =>
    request(app.getHttpServer()).post(path).set(headers);
  const cookies = (access: string, refresh: string) => ({
    Cookie: `__Host-access_token=${access}; __Host-refresh_token=${refresh}`,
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
        ConfigService,
        RateLimitConfig,
        {
          provide: RATE_LIMIT_STORE,
          useFactory: () => new MemoryRateLimitStore(),
        },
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
            ...client,
            $transaction: (run: (connection: object) => unknown) => run(client),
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

  describe('POST /refresh', () => {
    it.each(nonStrings)(
      'rejects a refresh token cookie that is %s',
      async (_name, value) => {
        const res = await post('/refresh', cookies(accessToken, value));

        expect(res.status).toBe(401);
        expect(res.headers['set-cookie']).toBeUndefined();
        expect(findFirst).not.toHaveBeenCalled();
      },
    );

    it.each(nonStrings)(
      'rejects an access token cookie that is %s',
      async (_name, value) => {
        await post('/refresh', cookies(value, REFRESH_TOKEN)).expect(401);
        expect(findFirst).not.toHaveBeenCalled();
      },
    );

    it('accepts valid cookies', async () => {
      const res = await post(
        '/refresh',
        cookies(accessToken, REFRESH_TOKEN),
      ).expect(200);
      const { refresh_token } = res.body as { refresh_token: string };
      expect(refresh_token).toMatch(/^[0-9a-f]{64}$/);
      expect(String(res.get('Set-Cookie'))).toContain(
        `__Host-refresh_token=${refresh_token};`,
      );
      const { payload } = await app
        .get(TokenService)
        .verify(
          (res.body as { access_token: string }).access_token,
          TokenPurpose.ACCESS,
        );
      // The current version, not the one of the old access token
      expect(payload).toMatchObject({ id: USER_ID, version: 4 });
      const setCookies = res.get('Set-Cookie');
      expect(setCookies).toHaveLength(2);
      for (const cookie of setCookies) {
        expect(cookie).toMatch(
          /^__Host-(access|refresh)_token=[^;]+; Max-Age=604800; Path=\/; Expires=[^;]+; HttpOnly; Secure; SameSite=Lax$/,
        );
      }
    });

    it('accepts valid headers, also next to unusable cookies', async () => {
      await post('/refresh', headers(REFRESH_TOKEN)).expect(200);
      await post('/refresh', {
        ...headers(REFRESH_TOKEN),
        ...cookies(accessToken, nonStrings[0][1]),
      }).expect(200);
    });

    it('rejects a wrong refresh token', async () => {
      await post('/refresh', cookies(accessToken, 'wrong')).expect(401);
      await post('/refresh', headers('wrong')).expect(401);
      await post('/refresh', headers(nonStrings[0][1])).expect(401);
    });
  });

  describe('POST /logout', () => {
    const path = '/logout';

    it.each(nonStrings)(
      'treats a token cookie that is %s as missing',
      async (_name, value) => {
        for (const pair of [
          cookies(accessToken, value),
          cookies(value, REFRESH_TOKEN),
        ]) {
          const res = await post(path, pair);

          expect(res.status).toBe(200);
          expect(res.headers['set-cookie']).toBeUndefined();
        }
        expect(findFirst).not.toHaveBeenCalled();
        expect(deleteSession).not.toHaveBeenCalled();
      },
    );

    it('logs out with valid cookies', async () => {
      const res = await post(path, cookies(accessToken, REFRESH_TOKEN));

      expect(res.status).toBe(200);
      for (const name of ['access_token', 'refresh_token']) {
        // Without these attributes a browser ignores the deletion
        expect(res.get('Set-Cookie')).toContain(
          `__Host-${name}=; Path=/; Expires=Thu, 01 Jan 1970 00:00:00 GMT; HttpOnly; Secure; SameSite=Lax`,
        );
      }
      expect(deleteSession).toHaveBeenCalledWith({
        where: { id: row.sessionId },
      });
      expect(updateUser).toHaveBeenCalledWith({
        where: { id: BigInt(USER_ID), isDeleted: false },
        data: { tokenVersion: { increment: 1 } },
      });
    });

    it.each(['/logout', `/logout/${USER_ID}`, '/refresh'])(
      'does not answer GET %s, which other sites can trigger',
      async (route) => {
        await request(app.getHttpServer())
          .get(route)
          .set(cookies(accessToken, REFRESH_TOKEN))
          .expect(404);
        expect(findFirst).not.toHaveBeenCalled();
      },
    );

    it('rejects a wrong refresh token, and clears the useless cookies', async () => {
      const res = await post(path, cookies(accessToken, 'wrong')).expect(401);
      expect(String(res.headers['set-cookie'])).toMatch(
        /__Host-access_token=;.*__Host-refresh_token=;/,
      );
      expect(deleteSession).not.toHaveBeenCalled();
      expect(updateUser).not.toHaveBeenCalled();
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
        async () => repository.endSession(USER_ID, token),
      ]) {
        await expect(call()).rejects.toMatchObject({ status: 401 });
      }
      expect(findFirst).not.toHaveBeenCalled();
      expect(deleteSession).not.toHaveBeenCalled();
    });
  });
});
