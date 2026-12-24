import { Logger, UnauthorizedException } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import cookieParser from 'cookie-parser';
import request from 'supertest';
import { requestContext } from '../logging/request-context';
import { SingleLineLogger } from '../logging/single-line.logger';
import { AuthenticationConf } from './authentication.conf';
import { AuthenticationController } from './authentication.controller';
import { AuthenticationRepository } from './authentication.repository';
import { AuthenticationService } from './authentication.service';
import { AuthUtils } from './auth.util';
import { GoogleRedirectGuard } from './guards';
import { TokenPurpose } from './token-purpose';
import { TokenService } from './token.service';
import { RateLimitConfig } from '../rate-limit/rate-limit.config';
import {
  MemoryRateLimitStore,
  RATE_LIMIT_STORE,
} from '../rate-limit/rate-limit.store';

const CLIENT_IP = '203.0.113.9';
const USERNAME = 'typed-username';
const PASSWORD = 'Typed-Password-1!';
const EMAIL = 'someone@gmail.test';
const REFRESH_TOKEN = 'stored-refresh-token';
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

describe('security event logging', () => {
  const user = {
    id: 7n,
    accountId: 10n,
    username: USERNAME,
    password: {},
    account: { name: '' },
  };
  const created = {
    user: { ...user, id: 8n },
    refreshToken: { token: REFRESH_TOKEN },
    userRole: { role: { name: 'Account Owner' } },
    permissions: [],
  };
  const repository = {
    getUserByUsername: jest.fn(),
    createUserAccount: jest.fn(),
    startSession: jest.fn(),
    getUserRolesAndPermissions: jest.fn(),
    getRefreshToken: jest.fn(),
    endSession: jest.fn(),
    rotateRefreshToken: jest.fn(),
    revokeSession: jest.fn(),
    getUserByProviderId: jest.fn(),
    createSsoUserAccount: jest.fn(),
    isVerifiedEmailTaken: jest.fn(),
  };
  const isPasswordCorrect = jest.fn();
  let profile: object | null;
  let app: NestExpressApplication;
  let accessToken: string;
  let output: string;

  const server = () => request(app.getHttpServer());
  const login = () =>
    server()
      .post('/login')
      .set('X-Forwarded-For', CLIENT_IP)
      .send({ username: USERNAME, password: PASSWORD });
  const signup = () =>
    server()
      .post('/signup')
      .set('X-Forwarded-For', CLIENT_IP)
      .send({ username: USERNAME, password: PASSWORD, email: EMAIL });
  const send = (method: 'get' | 'post', path: string, access?: string) => {
    const req = server()[method](path).set('X-Forwarded-For', CLIENT_IP);
    return access
      ? req.set(
          'Cookie',
          `__Host-access_token=${access}; __Host-refresh_token=${REFRESH_TOKEN}`,
        )
      : req;
  };
  const get = (path: string) => send('get', path);
  const post = (path: string, access?: string) => send('post', path, access);

  /** Checks that the outcome is on one line with the id, address and user. */
  const expectEvent = (
    res: request.Response,
    message: string,
    userId: number | '-',
  ) => {
    const requestId = res.headers['x-request-id'];
    expect(requestId).toMatch(UUID);
    const lines = output.split('\n').filter((line) => line.includes(message));
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain(
      `request=${requestId} ip=${CLIENT_IP} user=${userId} ${message}`,
    );
  };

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
        TokenService,
        {
          provide: AuthUtils,
          useValue: {
            isPasswordCorrect,
            isCheapToCheck: () => false,
            needsRehash: () => false,
            hashPassword: async () => ({}),
          },
        },
        { provide: AuthenticationRepository, useValue: repository },
        {
          provide: AuthenticationConf,
          useValue: {
            jwt_secret: 'unit-test-secret',
            jwt_expire_in: '1h',
            sso_login_success_redirect_url: 'https://app.test/welcome',
            sso_error_page_url: 'https://app.test/sso-error',
          },
        },
      ],
    })
      .overrideGuard(GoogleRedirectGuard)
      .useValue({
        canActivate: (context: {
          switchToHttp: () => { getRequest: () => { user: unknown } };
        }) => {
          context.switchToHttp().getRequest().user = profile;
          return true;
        },
      })
      .compile();
    accessToken = await module
      .get(TokenService)
      .sign(
        { id: 7, account: 10, roles: [], permissions: [] },
        TokenPurpose.ACCESS,
      );
    app = module.createNestApplication<NestExpressApplication>({
      logger: new SingleLineLogger({ colors: false }),
    });
    app.set('trust proxy', 1);
    app.use(requestContext);
    app.use(cookieParser());
    await app.init();
  });

  afterAll(async () => {
    await app?.close();
    Logger.overrideLogger(true);
  });

  beforeEach(() => {
    jest.resetAllMocks();
    output = '';
    for (const stream of [process.stdout, process.stderr]) {
      jest.spyOn(stream, 'write').mockImplementation((text) => {
        output += String(text);
        return true;
      });
    }
    isPasswordCorrect.mockResolvedValue(true);
    repository.getUserByUsername.mockResolvedValue(user);
    repository.createUserAccount.mockResolvedValue(created);
    repository.createSsoUserAccount.mockResolvedValue(created);
    repository.getUserByProviderId.mockResolvedValue(user);
    repository.startSession.mockResolvedValue({ token: REFRESH_TOKEN });
    repository.getUserRolesAndPermissions.mockResolvedValue({
      roles: [],
      permissions: [],
    });
    repository.getRefreshToken.mockResolvedValue({
      sessionId: 2n,
      session: { user },
    });
    repository.rotateRefreshToken.mockResolvedValue({
      outcome: 'rotated',
      token: REFRESH_TOKEN,
    });
    repository.endSession.mockResolvedValue({});
    profile = { id: 'google-id', email: EMAIL, verified: true };
  });

  afterEach(() => {
    jest.restoreAllMocks();
    for (const secret of [USERNAME, PASSWORD, REFRESH_TOKEN, accessToken]) {
      expect(output).not.toContain(secret);
    }
  });

  describe('login', () => {
    it('logs a success', async () => {
      expectEvent(await login().expect(201), 'Login successful', 7);
    });

    it('logs which account a failed attempt was made against', async () => {
      isPasswordCorrect.mockResolvedValue(false);

      expectEvent(await login().expect(401), 'Login failed', 7);
    });

    it('answers the same for an unknown user, and logs no user id', async () => {
      isPasswordCorrect.mockResolvedValue(false);
      const existing = await login();
      output = '';
      repository.getUserByUsername.mockResolvedValue(null);
      const unknown = await login();

      expectEvent(unknown, 'Login failed', '-');
      const comparable = ({ status, body, headers }: request.Response) => ({
        status,
        body: body as unknown,
        headers: { ...headers, 'x-request-id': '', date: '' },
      });
      expect(comparable(unknown)).toEqual(comparable(existing));
    });

    it('does not repeat what an unexpected error quotes', async () => {
      repository.getUserByUsername.mockRejectedValue(
        new TypeError('database unavailable'),
      );

      const res = await login().expect(500);

      expectEvent(res, 'Login failed: TypeError', '-');
    });
  });

  describe('signup', () => {
    it('logs a success', async () => {
      repository.getUserByUsername.mockResolvedValue(null);

      expectEvent(await signup().expect(201), 'Signup successful', 8);
      expect(output).not.toContain(EMAIL);
    });

    it('logs a failure', async () => {
      expectEvent(await signup().expect(401), 'Signup failed', 7);
      expect(output).not.toContain(EMAIL);
    });
  });

  describe('refresh', () => {
    it('logs a success', async () => {
      const res = await post('/refresh', accessToken).expect(200);

      expectEvent(res, 'Refresh successful', 7);
    });

    it('logs a rejected refresh token', async () => {
      repository.getRefreshToken.mockResolvedValue(null);

      const res = await post('/refresh', accessToken).expect(401);

      expectEvent(res, 'Refresh failed', 7);
    });

    it('warns about a refresh token that was used before', async () => {
      repository.rotateRefreshToken.mockResolvedValue({ outcome: 'reused' });

      const res = await post('/refresh', accessToken).expect(401);

      expectEvent(res, 'A used refresh token was presented again', 7);
    });

    it.each([undefined, 'forged'])(
      'logs an access token that is %s',
      async (token) => {
        const res = await post('/refresh', token).expect(401);

        expectEvent(res, 'Refresh failed', '-');
      },
    );
  });

  describe('logout', () => {
    it('logs a success', async () => {
      const res = await post('/logout', accessToken).expect(200);

      expectEvent(res, 'Logout successful', 7);
    });

    it('logs a rejected refresh token', async () => {
      repository.endSession.mockRejectedValue(new UnauthorizedException());

      const res = await post('/logout', accessToken).expect(401);

      expectEvent(res, 'Logout failed', 7);
    });

    it('logs a request without tokens', async () => {
      const res = await post('/logout').expect(200);

      expectEvent(res, 'Logout skipped', '-');
    });
  });

  describe('Google sign-in', () => {
    it('logs a login', async () => {
      const res = await get('/google/redirect').expect(302);

      expectEvent(res, 'Google authentication successful', 7);
    });

    it('logs a signup', async () => {
      repository.getUserByProviderId.mockResolvedValue(null);

      const res = await get('/google/redirect').expect(302);

      expectEvent(res, 'Google authentication successful', 8);
    });

    it('logs a rejected user', async () => {
      repository.getUserByProviderId.mockResolvedValue({
        ...user,
        isBlocked: true,
      });

      const res = await get('/google/redirect').expect(302);

      expectEvent(res, 'Error in Google authentication', 7);
    });

    it('logs a failed callback', async () => {
      profile = null;

      const res = await get('/google/redirect').expect(302);

      expectEvent(res, 'Error in Google authentication', '-');
    });
  });
});
