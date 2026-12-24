import { createHash } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import cookieParser from 'cookie-parser';
import request from 'supertest';
import { AuthenticationConf } from './authentication.conf';
import { AuthenticationController } from './authentication.controller';
import { AuthenticationRepository } from './authentication.repository';
import { AuthenticationService } from './authentication.service';
import { AuthUtils } from './auth.util';
import { GoogleStrategy } from './strategies/google.strategy';
import { OAUTH_STATE_COOKIE } from './strategies/oauth-state.store';
import { TokenService } from './token.service';
import { RateLimitConfig } from '../rate-limit/rate-limit.config';
import {
  MemoryRateLimitStore,
  RATE_LIMIT_STORE,
} from '../rate-limit/rate-limit.store';

const SUCCESS_URL = 'https://app.test/welcome';
const ERROR_URL = 'https://app.test/sso-error';

describe('Google SSO', () => {
  const ssoUser = {
    id: 1n,
    accountId: 10n,
    username: 'user@gmail.test',
    refreshToken: { token: 'refresh' },
  };
  const repository = {
    getUserByProviderId: jest.fn(),
    getOrCreateUserRefreshToken: jest.fn(),
    getUserRolesAndPermissions: jest.fn(),
    isEmailExist: jest.fn(),
    createSsoUserAccount: jest.fn(),
  };
  // Stand-ins for the two requests the strategy sends to Google
  const exchangeCode = jest.fn();
  const fetchProfile = jest.fn();
  let app: INestApplication;

  const get = (path: string, cookie?: string) => {
    const req = request(app.getHttpServer()).get(path);
    return cookie ? req.set('Cookie', cookie) : req;
  };
  const stateCookie = (res: request.Response) =>
    ((res.headers['set-cookie'] ?? []) as unknown as string[]).find((it) =>
      it.startsWith(`${OAUTH_STATE_COOKIE}=`),
    );
  const start = async (path = '/google/login') => {
    const res = await get(path).expect(302);
    return {
      query: new URL(res.headers.location).searchParams,
      setCookie: stateCookie(res),
      cookie: stateCookie(res).split(';')[0],
    };
  };
  const callback = (state: string | null, cookie?: string) =>
    get(
      `/google/redirect?code=the-code${state === null ? '' : `&state=${state}`}`,
      cookie,
    );
  const expectRejected = (res: request.Response) => {
    expect(res.status).toBe(302);
    expect(res.headers.location).toContain(ERROR_URL);
    expect(String(res.headers['set-cookie'])).not.toContain('access_token');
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
        GoogleStrategy,
        { provide: AuthUtils, useValue: {} },
        { provide: TokenService, useValue: { sign: async () => 'jwt' } },
        { provide: AuthenticationRepository, useValue: repository },
        {
          provide: AuthenticationConf,
          useValue: {
            google_client_id: 'client-id',
            google_client_secret: 'client-secret',
            google_redirect_url: 'https://auth.test/google/redirect',
            sso_login_success_redirect_url: SUCCESS_URL,
            sso_error_page_url: ERROR_URL,
          },
        },
      ],
    }).compile();
    const oauth2 = (module.get(GoogleStrategy) as any)._oauth2;
    oauth2.getOAuthAccessToken = exchangeCode;
    oauth2.get = fetchProfile;
    app = module.createNestApplication({ logger: false });
    app.use(cookieParser());
    await app.init();
  });

  afterAll(() => app?.close());

  const googleReports = (claims: object) =>
    fetchProfile.mockImplementation((_url, _token, done) =>
      done(null, JSON.stringify({ sub: 'google-id', ...claims })),
    );

  beforeEach(() => {
    jest.resetAllMocks();
    exchangeCode.mockImplementation((_code, _params, done) =>
      done(null, 'google-access-token', undefined, {}),
    );
    googleReports({ email: 'user@gmail.test', email_verified: true });
    repository.getUserByProviderId.mockResolvedValue(ssoUser);
    repository.getOrCreateUserRefreshToken.mockResolvedValue({
      token: 'refresh',
    });
    repository.getUserRolesAndPermissions.mockResolvedValue({
      roles: [],
      permissions: [],
    });
  });

  describe('starting the flow', () => {
    it.each(['/google/login', '/google/signup'])(
      '%s binds the flow to the browser',
      async (path) => {
        const { query, setCookie, cookie } = await start(path);
        const [state, verifier] = cookie.split('=')[1].split('.');

        expect(state).toHaveLength(43);
        expect(query.get('state')).toBe(state);
        expect(query.get('code_challenge_method')).toBe('S256');
        expect(query.get('code_challenge')).toBe(
          createHash('sha256').update(verifier).digest('base64url'),
        );
        for (const attribute of [
          'Max-Age=600',
          'Path=/',
          'HttpOnly',
          'Secure',
          'SameSite=Lax',
        ]) {
          expect(setCookie).toContain(attribute);
        }
      },
    );

    it('uses a new state every time', async () => {
      const first = await start();
      const second = await start();

      expect(first.query.get('state')).not.toBe(second.query.get('state'));
    });
  });

  describe('callback', () => {
    it('logs in the browser that started the flow', async () => {
      const { query, cookie } = await start();

      const res = await callback(query.get('state'), cookie);

      expect(res.headers.location).toBe(SUCCESS_URL);
      expect(String(res.headers['set-cookie'])).toContain(
        '__Host-access_token=jwt',
      );
      expect(stateCookie(res)).toContain('Expires=Thu, 01 Jan 1970');
      expect(exchangeCode.mock.calls[0][1].code_verifier).toBe(
        cookie.split('.')[1],
      );
    });

    it('logs in a user whose refresh token was removed by logout', async () => {
      repository.getUserByProviderId.mockResolvedValue({
        ...ssoUser,
        refreshToken: null,
      });
      const { query, cookie } = await start();

      const res = await callback(query.get('state'), cookie);

      expect(res.headers.location).toBe(SUCCESS_URL);
      expect(String(res.headers['set-cookie'])).toContain(
        '__Host-refresh_token=refresh',
      );
    });

    it('rejects a response from a flow another browser started', async () => {
      const attacker = await start();
      const victim = await start();

      expectRejected(await callback(attacker.query.get('state')));
      expectRejected(
        await callback(attacker.query.get('state'), victim.cookie),
      );
      expect(exchangeCode).not.toHaveBeenCalled();
    });

    it.each([
      ['no state', null, `${OAUTH_STATE_COOKIE}=state.verifier`],
      ['an empty state', '', `${OAUTH_STATE_COOKIE}=.verifier`],
      ['no verifier', 'state', `${OAUTH_STATE_COOKIE}=state`],
      ['a JSON cookie', 'state', `${OAUTH_STATE_COOKIE}=j:["state"]`],
    ])('rejects %s', async (_name, state, cookie) => {
      expectRejected(await callback(state, cookie));
      expect(exchangeCode).not.toHaveBeenCalled();
    });

    it('sends a user who denied consent to the error page', async () => {
      expectRejected(await get('/google/redirect?error=access_denied'));
    });

    it('sends the user to the error page when the code exchange fails', async () => {
      const { query, cookie } = await start();
      exchangeCode.mockImplementation((_code, _params, done) =>
        done({ statusCode: 400, data: '{"error":"invalid_grant"}' }),
      );

      expectRejected(await callback(query.get('state'), cookie));
    });
  });

  describe('account status', () => {
    it.each([
      ['blocked', { isBlocked: true }],
      ['deleted', { isDeleted: true }],
    ])('sends a %s user to the error page', async (_name, status) => {
      repository.getUserByProviderId.mockResolvedValue({
        ...ssoUser,
        ...status,
      });
      const { query, cookie } = await start();

      const res = await callback(query.get('state'), cookie);

      expectRejected(res);
      expect(String(res.headers['set-cookie'])).not.toContain('refresh_token');
      expect(repository.createSsoUserAccount).not.toHaveBeenCalled();
    });
  });

  describe('email verification', () => {
    it.each([
      ['unverified', { email: 'user@gmail.test', email_verified: false }],
      ['of unknown status', { email: 'user@gmail.test' }],
      ['missing', {}],
    ])('rejects an email that is %s', async (_name, claims) => {
      googleReports(claims);

      for (const existing of [ssoUser, null]) {
        repository.getUserByProviderId.mockResolvedValue(existing);
        const { query, cookie } = await start();
        expectRejected(await callback(query.get('state'), cookie));
      }
      expect(repository.createSsoUserAccount).not.toHaveBeenCalled();
    });

    it('creates an account for a verified email', async () => {
      repository.getUserByProviderId.mockResolvedValue(null);
      repository.isEmailExist.mockResolvedValue(false);
      repository.createSsoUserAccount.mockResolvedValue({
        user: { ...ssoUser, account: { name: '' } },
        userRole: { role: { name: 'Account Owner' } },
        permissions: [],
      });
      const { query, cookie } = await start('/google/signup');

      const res = await callback(query.get('state'), cookie);

      expect(res.headers.location).toBe(SUCCESS_URL);
      expect(repository.createSsoUserAccount).toHaveBeenCalledTimes(1);
    });
  });
});
