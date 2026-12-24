import { randomBytes } from 'node:crypto';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { LoginResponse } from '../src/auth/entities';
import { createCorsOptions } from '../src/cors-options';
import {
  hashRefreshToken,
  REFRESH_TOKEN_REUSE_GRACE_MS,
} from '../src/auth/refresh-token';
import { PrismaService } from '../src/data-access';
import { installMiddleware } from '../src/install-middleware';
import { createValidationPipe } from '../src/validation-pipe';

describe('Auth service (e2e)', () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;

  beforeAll(async () => {
    // Some modules create a PrismaService of their own. Sharing one lets afterAll close every connection.
    prisma = new PrismaService();
    const moduleFixture = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(PrismaService)
      .useValue(prisma)
      .compile();

    app = moduleFixture.createNestApplication<NestExpressApplication>();
    // The same request handling as in main.ts
    installMiddleware(app, false, createCorsOptions(undefined, undefined), []);
    app.useGlobalPipes(createValidationPipe());
    await app.init();
  });

  afterAll(async () => {
    await app?.close();
    await prisma?.$disconnect();
  });

  const http = () => request(app.getHttpServer());

  // Names are random, so the tests can run again on the same database
  const newCredentials = () => ({
    username: `e2e_${randomBytes(8).toString('hex')}`,
    password: `Aa1!${randomBytes(12).toString('hex')}`,
  });

  async function signup(credentials = newCredentials()) {
    const response = await http().post('/signup').send(credentials).expect(201);
    return { ...credentials, session: response.body as LoginResponse };
  }

  const cookies = (session: { access_token: string; refresh_token: string }) =>
    `__Host-access_token=${session.access_token}; __Host-refresh_token=${session.refresh_token}`;

  it('signs up a user, whose access token then reads that user', async () => {
    const { username, session } = await signup();

    const response = await http()
      .get(`/user/${session.user.id}`)
      .auth(session.access_token, { type: 'bearer' })
      .expect(200);

    expect(response.body).toMatchObject({ id: session.user.id, username });
  });

  it('sets the token cookies as HttpOnly, Secure and SameSite', async () => {
    const response = await http()
      .post('/signup')
      .send(newCredentials())
      .expect(201);

    const setCookies = response.get('Set-Cookie');
    for (const name of ['access_token', 'refresh_token']) {
      const cookie = setCookies.find((it) => it.startsWith(`__Host-${name}=`));
      expect(cookie).toMatch(/; HttpOnly/);
      expect(cookie).toMatch(/; Secure/);
      expect(cookie).toMatch(/; SameSite=Lax/);
      expect(cookie).toMatch(/; Max-Age=604800/);
    }
  });

  it('answers 400 for a signup with a weak password', async () => {
    await http()
      .post('/signup')
      .send({ ...newCredentials(), password: 'weak' })
      .expect(400);
  });

  it('answers 400 for a signup with a property that it does not declare', async () => {
    const credentials = newCredentials();

    const response = await http()
      .post('/signup')
      .send({ ...credentials, isVerified: true })
      .expect(400);

    expect(response.body).toMatchObject({
      message: ['property isVerified should not exist'],
    });
    await http().post('/login').send(credentials).expect(401);
  });

  it('keeps token responses out of caches and sets the security headers', async () => {
    const { headers } = await http()
      .post('/signup')
      .send(newCredentials())
      .expect(201);

    expect(headers).toMatchObject({
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
      'x-frame-options': 'SAMEORIGIN',
    });
    expect(headers['strict-transport-security']).toMatch(/^max-age=\d+$/);
    expect(headers['content-security-policy']).toContain("default-src 'self'");
    expect(headers).not.toHaveProperty('x-powered-by');
  });

  it('logs in with the right password only', async () => {
    const { username, password, session } = await signup();

    const response = await http()
      .post('/login')
      .send({ username, password })
      .expect(201);
    expect((response.body as LoginResponse).user.id).toBe(session.user.id);

    await http()
      .post('/login')
      .send({ username, password: `${password}x` })
      .expect(401);
  });

  it('answers 401 for a user request without a token', async () => {
    const { session } = await signup();

    await http().get(`/user/${session.user.id}`).expect(401);
  });

  it('answers 404 for a user in another account', async () => {
    const { session: caller } = await signup();
    const { session: other } = await signup();

    await http()
      .get(`/user/${other.user.id}`)
      .auth(caller.access_token, { type: 'bearer' })
      .expect(404);
  });

  it('refreshes a session until the user logs out', async () => {
    const { session } = await signup();

    const refreshed = await http()
      .post('/refresh')
      .set('Cookie', cookies(session))
      .expect(200);
    const current = refreshed.body as LoginResponse;

    await http()
      .get(`/user/${session.user.id}`)
      .set('Cookie', cookies(current))
      .expect(200);
    await http().post('/logout').set('Cookie', cookies(current)).expect(200);
    await http().post('/refresh').set('Cookie', cookies(current)).expect(401);
  });

  describe('refresh token sessions', () => {
    const refresh = (session: {
      access_token: string;
      refresh_token: string;
    }) => http().post('/refresh').set('Cookie', cookies(session));
    const claimsOf = (accessToken: string) =>
      JSON.parse(
        Buffer.from(accessToken.split('.')[1], 'base64url').toString(),
      ) as { id: number; roles: string[] };
    const readUser = (session: LoginResponse) =>
      http()
        .get(`/user/${claimsOf(session.access_token).id}`)
        .auth(session.access_token, { type: 'bearer' });
    const tokenRow = (token: string) =>
      prisma.refresh_token.findUnique({
        where: { tokenHash: hashRefreshToken(token) },
      });

    it('replaces the token on every refresh, and accepts simultaneous ones', async () => {
      const { session } = await signup();

      const responses = await Promise.all(
        [1, 2, 3].map(() => refresh(session)),
      );

      expect(responses.map(({ status }) => status)).toEqual([200, 200, 200]);
      const tokens = responses.map(
        ({ body }) => (body as LoginResponse).refresh_token,
      );
      expect(new Set([session.refresh_token, ...tokens]).size).toBe(4);
      expect(await tokenRow(session.refresh_token)).toMatchObject({
        usedAt: expect.any(Date) as unknown,
      });
    });

    it('ends the whole session when a used token comes back later', async () => {
      const { username, password, session } = await signup();
      const login = await http().post('/login').send({ username, password });
      const otherDevice = login.body as LoginResponse;
      const refreshed = await refresh(session).expect(200);
      const current = refreshed.body as LoginResponse;
      await prisma.refresh_token.update({
        where: { tokenHash: hashRefreshToken(session.refresh_token) },
        data: {
          usedAt: new Date(Date.now() - REFRESH_TOKEN_REUSE_GRACE_MS - 1000),
        },
      });

      await refresh(session).expect(401);

      await refresh(current).expect(401);
      // The thief may hold the access token too
      await readUser(current).expect(401);
      expect(await tokenRow(session.refresh_token)).toBeNull();
      await refresh(otherDevice).expect(200);
    });

    it('rejects an expired token', async () => {
      const { session } = await signup();
      await prisma.refresh_token.update({
        where: { tokenHash: hashRefreshToken(session.refresh_token) },
        data: { expiresAt: new Date(Date.now() - 1000) },
      });

      await refresh(session).expect(401);
    });

    it('logs out one device only', async () => {
      const { username, password, session } = await signup();
      const login = await http().post('/login').send({ username, password });

      await http().post('/logout').set('Cookie', cookies(session)).expect(200);

      await refresh(session).expect(401);
      // The other device needs a new access token, which its own session still gives it
      const other = await refresh(login.body as LoginResponse).expect(200);
      await readUser(other.body as LoginResponse).expect(200);
    });

    it('lets no refresh survive a simultaneous logout', async () => {
      const { session } = await signup();

      const [refreshed, loggedOut] = await Promise.all([
        refresh(session),
        http().post('/logout').set('Cookie', cookies(session)),
      ]);

      expect(loggedOut.status).toBe(200);
      expect([200, 401]).toContain(refreshed.status);
      expect(
        await prisma.refresh_session.count({
          where: { userId: BigInt(session.user.id) },
        }),
      ).toBe(0);
    });

    it('takes the roles from the database, not from the old token', async () => {
      const { session } = await signup();
      expect(claimsOf(session.access_token).roles).toEqual(['Account Owner']);
      await prisma.user_role.deleteMany({
        where: { userId: BigInt(session.user.id) },
      });

      const refreshed = await refresh(session).expect(200);
      const current = refreshed.body as LoginResponse;

      expect(claimsOf(current.access_token).roles).toEqual([]);
    });

    it('does not bring the session back when a blocked user is unblocked', async () => {
      const { session } = await signup();
      const setBlocked = (isBlocked: boolean) =>
        prisma.user.update({
          where: { id: BigInt(session.user.id) },
          data: { isBlocked },
        });

      await setBlocked(true);
      await refresh(session).expect(401);
      await setBlocked(false);

      await refresh(session).expect(401);
    });
  });

  it('revokes the access tokens of a user who logs out', async () => {
    const { username, password, session } = await signup();
    const readUser = (accessToken: string) =>
      http()
        .get(`/user/${session.user.id}`)
        .auth(accessToken, { type: 'bearer' });

    await http().post('/logout').set('Cookie', cookies(session)).expect(200);
    await readUser(session.access_token).expect(401);

    const response = await http()
      .post('/login')
      .send({ username, password })
      .expect(201);
    const next = response.body as LoginResponse;
    await readUser(next.access_token).expect(200);
    await readUser(session.access_token).expect(401);

    const refreshed = await http()
      .post('/refresh')
      .set('Cookie', cookies(next))
      .expect(200);
    await readUser((refreshed.body as LoginResponse).access_token).expect(200);
  });

  it.each([{ isBlocked: true }, { isDeleted: true }])(
    'rejects the access token of a user with %j',
    async (state) => {
      const { session } = await signup();
      await prisma.user.update({
        where: { id: BigInt(session.user.id) },
        data: state,
      });

      await http()
        .get(`/user/${session.user.id}`)
        .auth(session.access_token, { type: 'bearer' })
        .expect(401);
    },
  );
});
