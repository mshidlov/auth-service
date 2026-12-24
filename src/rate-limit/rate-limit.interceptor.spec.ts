import { Logger, ValidationPipe } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { Test } from '@nestjs/testing';
import passport from 'passport';
import request from 'supertest';
import { AuthUtils } from '../auth/auth.util';
import { AuthenticationConf } from '../auth/authentication.conf';
import { AuthenticationController } from '../auth/authentication.controller';
import { AuthenticationRepository } from '../auth/authentication.repository';
import { AuthenticationService } from '../auth/authentication.service';
import { TokenService } from '../auth/token.service';
import { createCorsOptions } from '../cors-options';
import { installMiddleware } from '../install-middleware';
import { RateLimitConfig } from './rate-limit.config';
import { MemoryRateLimitStore, RATE_LIMIT_STORE } from './rate-limit.store';

const MINUTE = 60_000;
const PASSWORD = 'Correct-Horse-1!';
const CLIENT = '203.0.113.9';

// Some tests send more than 50 requests, which is slow on a busy machine
jest.setTimeout(30_000);

describe('RateLimitInterceptor', () => {
  let app: NestExpressApplication;
  let now: number;

  // Stand-ins for the database and the password hashing. Only "john" exists.
  const repository = {
    getUserByUsername: jest.fn(async (username: string) =>
      username.toLowerCase() === 'john'
        ? { id: 1n, accountId: 1n, username: 'john', password: { id: 1n } }
        : null,
    ),
    startSession: jest.fn(async () => ({ token: 'refresh' })),
    getUserRolesAndPermissions: jest.fn(async () => ({
      roles: [],
      permissions: [],
    })),
  };
  const utils = {
    isPasswordCorrect: jest.fn(
      async (_saved: unknown, attempt: string) => attempt === PASSWORD,
    ),
    hashPassword: jest.fn(async () => ({})),
    isCheapToCheck: () => false,
    needsRehash: () => false,
  };

  const start = async (environment: Record<string, string> = {}) => {
    const module = await Test.createTestingModule({
      controllers: [AuthenticationController],
      providers: [
        AuthenticationService,
        RateLimitConfig,
        { provide: AuthenticationRepository, useValue: repository },
        { provide: AuthUtils, useValue: utils },
        { provide: TokenService, useValue: { sign: async () => 'jwt' } },
        { provide: AuthenticationConf, useValue: {} },
        {
          provide: ConfigService,
          useValue: { get: (name: string) => environment[name] },
        },
        {
          provide: RATE_LIMIT_STORE,
          useFactory: () => new MemoryRateLimitStore(),
        },
      ],
    }).compile();
    app = module.createNestApplication<NestExpressApplication>();
    // One proxy, so that the tests can choose the client address
    installMiddleware(app, 1, createCorsOptions(undefined, undefined), []);
    app.useGlobalPipes(new ValidationPipe());
    await app.listen(0, '127.0.0.1');
  };

  const post = (path: string, body: object, address = CLIENT) =>
    request(app.getHttpServer())
      .post(path)
      .set('X-Forwarded-For', address)
      .send(body);
  const login = (username: unknown, password: string, address?: string) =>
    post('/login', { username, password }, address);
  const fail = async (times: number, username: string, address?: string) => {
    for (let i = 0; i < times; i++) {
      await login(username, 'wrong', address).expect(401);
    }
  };
  const failFromManyAddresses = async (times: number, username: string) => {
    for (let i = 0; i < times; i++) {
      await login(username, 'wrong', `198.51.100.${i}`).expect(401);
    }
  };

  beforeEach(() => {
    now = 0;
    jest.clearAllMocks();
    jest.spyOn(performance, 'now').mockImplementation(() => now);
    for (const level of ['log', 'warn', 'error'] as const) {
      jest.spyOn(Logger.prototype, level).mockImplementation();
    }
  });
  afterEach(async () => {
    jest.restoreAllMocks();
    await app.close();
  });

  describe('limits by address', () => {
    // Attempts count, also when validation or the service rejects them
    it.each([
      ['/login', 20, MINUTE, 400],
      ['/signup', 10, 60 * MINUTE, 400],
      ['/refresh', 30, MINUTE, 401],
    ])('%s to %d requests per %d ms', async (path, max, window, status) => {
      await start();
      for (let i = 0; i < max; i++) {
        await post(path, {}).expect(status);
      }

      now = 1500;
      const blocked = await post(path, {}).expect(429);
      expect(blocked.headers['retry-after']).toBe(
        String(Math.ceil((window - now) / 1000)),
      );
      await post(path, {}, '203.0.113.10').expect(status);

      now = window;
      await post(path, {}).expect(status);
    });

    it('counts an IPv6 /64 as one client', async () => {
      await start({ RATE_LIMIT_LOGIN_ADDRESS: '2/60' });
      await login('jane', 'wrong', '2001:db8:1:2::1').expect(401);
      await login('jane', 'wrong', '2001:db8:1:2:ffff::9').expect(401);

      await login('jane', 'wrong', '2001:db8:1:2::3').expect(429);
      await login('jane', 'wrong', '2001:db8:1:3::1').expect(401);
    });

    it('ignores addresses that the client puts in X-Forwarded-For', async () => {
      await start({ RATE_LIMIT_LOGIN_ADDRESS: '1/60' });
      await login('jane', 'wrong', `6.6.6.1, ${CLIENT}`).expect(401);

      await login('jane', 'wrong', `6.6.6.2, ${CLIENT}`).expect(429);
    });
  });

  describe('limits failed logins', () => {
    it('to 5 per username and address in 15 minutes', async () => {
      await start();
      await fail(5, 'john');

      now = 14 * MINUTE;
      const blocked = await login('john', PASSWORD).expect(429);
      expect(blocked.headers['retry-after']).toBe('60');
      await login('john', PASSWORD, '203.0.113.10').expect(201);
      await login('jane', 'wrong').expect(401);

      now = 15 * MINUTE;
      await login('john', PASSWORD).expect(201);
    });

    it('to 50 per username from all addresses in 15 minutes', async () => {
      await start();
      await failFromManyAddresses(50, 'john');

      now = MINUTE;
      const blocked = await login('john', PASSWORD).expect(429);
      expect(blocked.headers['retry-after']).toBe('840');

      now = 15 * MINUTE;
      await login('john', PASSWORD).expect(201);
    });

    it('without hashing a password or querying the database while blocked', async () => {
      await start();
      await fail(5, 'john');
      await fail(5, 'jane');
      jest.clearAllMocks();

      await login('john', PASSWORD).expect(429);
      await login('jane', 'wrong').expect(429);

      for (const mock of [
        ...Object.values(repository),
        utils.hashPassword,
        utils.isPasswordCorrect,
      ]) {
        expect(mock).not.toHaveBeenCalled();
      }
    });

    it('in the same way for known and unknown usernames', async () => {
      const answers = async (username: string) => {
        const result: unknown[] = [];
        for (let i = 0; i < 7; i++) {
          const response = await login(username, 'wrong');
          const headers = { ...response.headers } as Record<string, string>;
          delete headers['x-request-id'];
          delete headers.date;
          result.push({
            status: response.status,
            body: response.body as unknown,
            headers,
          });
        }
        return result;
      };
      await start();

      const known = await answers('john');
      expect(known.map((it: { status: number }) => it.status)).toEqual([
        401, 401, 401, 401, 401, 429, 429,
      ]);
      expect(await answers('jane')).toEqual(known);
    });

    it('per account, not per spelling', async () => {
      await start();
      for (const name of ['john', 'JOHN', 'jöhn', 'john  ', 'jo\u200bhn']) {
        await fail(1, name);
      }

      await login('John', PASSWORD).expect(429);
    });

    it('also when they are sent in parallel', async () => {
      await start();
      const answers = await Promise.all(
        Array.from({ length: 15 }, () => login('john', 'wrong')),
      );

      expect(answers.filter((it) => it.status === 401)).toHaveLength(5);
      expect(answers.filter((it) => it.status === 429)).toHaveLength(10);
      expect(utils.isPasswordCorrect).toHaveBeenCalledTimes(5);
    });

    it('and forgets those of the same address after a successful login', async () => {
      await start();
      await fail(4, 'john');
      await fail(4, 'john', '203.0.113.10');
      await login('john', PASSWORD).expect(201);

      await fail(5, 'john');
      await login('john', PASSWORD).expect(429);
      await fail(1, 'john', '203.0.113.10');
      await login('john', PASSWORD, '203.0.113.10').expect(429);
    });

    it('and keeps those of all addresses after a successful login', async () => {
      await start({ RATE_LIMIT_LOGIN_USERNAME: '3/900' });
      await failFromManyAddresses(2, 'john');
      await login('john', PASSWORD).expect(201);
      await login('john', PASSWORD).expect(201);
      await fail(1, 'john');

      await login('john', PASSWORD, '203.0.113.10').expect(429);
    });

    it('and does not count requests that fail in another way', async () => {
      await start({ RATE_LIMIT_LOGIN_USERNAME: '5/900' });
      for (let i = 0; i < 3; i++) {
        await post('/login', { username: 'john' }).expect(400);
        repository.getUserByUsername.mockRejectedValueOnce(new Error('down'));
        await login('john', PASSWORD).expect(500);
      }

      await fail(5, 'john');
      await login('john', PASSWORD).expect(429);
    });

    it('and does not count a login that another limit blocks', async () => {
      await start({ RATE_LIMIT_LOGIN_USERNAME: '1/60' });
      await fail(1, 'john', '203.0.113.10');
      for (let i = 0; i < 6; i++) {
        await login('john', 'wrong').expect(429);
      }

      now = MINUTE;
      await login('john', PASSWORD).expect(201);
    });
  });

  it.each([
    ['a missing username', { password: 'x' }],
    ['a number', { username: 1, password: 'x' }],
    ['an object', { username: { toString: 1 }, password: 'x' }],
    ['a list', { username: ['john'], password: 'x' }],
    ['a list as body', []],
    ['an oversized username', { username: 'a'.repeat(90_000), password: 'x' }],
    [
      'an oversized username of characters that MySQL ignores',
      { username: `john${'\ufe0f'.repeat(20_000)}`, password: 'x' },
    ],
  ])('answers 400 for %s', async (_name, body) => {
    await start();

    await post('/login', body).expect(400);
    expect(repository.getUserByUsername).not.toHaveBeenCalled();
  });

  it('answers 400 for a login without a body', async () => {
    await start();

    await request(app.getHttpServer()).post('/login').expect(400);
  });

  it('leaves logout and the Google routes alone', async () => {
    passport.use('google', {
      authenticate(this: { redirect: (url: string) => void }) {
        this.redirect('https://google.test/');
      },
    } as unknown as passport.Strategy);
    await start();

    for (let i = 0; i < 40; i++) {
      await post('/logout', {}).expect(200);
      await request(app.getHttpServer()).get('/google/login').expect(302);
    }
    passport.unuse('google');
  });

  it('logs one line per blocked request, without the username', async () => {
    await start();
    await fail(5, 'john');
    const warn = jest.mocked(Logger.prototype.warn);
    warn.mockClear();

    const blocked = await login('john', 'wrong').expect(429);

    expect(blocked.body).toEqual({
      statusCode: 429,
      message: 'Too many requests, please try again later.',
    });
    expect(warn.mock.calls).toEqual([
      ['Blocked by rate limit: login failures per username and address'],
    ]);
  });

  it('lets scripts of other origins read Retry-After', async () => {
    await start({ RATE_LIMIT_REFRESH_ADDRESS: '1/60' });
    await post('/refresh', {}).expect(401);

    const { headers } = await post('/refresh', {})
      .set('Origin', 'https://app.example.com')
      .expect(429);

    expect(headers['access-control-expose-headers']).toBe('Retry-After');
  });

  it('documents the 429 of the limited routes only', async () => {
    await start();
    const { paths } = SwaggerModule.createDocument(
      app,
      new DocumentBuilder().build(),
    );

    const limited = Object.keys(paths).filter(
      (path) => paths[path].post?.responses['429'],
    );
    expect(limited.sort()).toEqual(['/login', '/refresh', '/signup']);
  });
});
