import { randomBytes } from 'node:crypto';
import { ValidationPipe } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { LoginResponse } from '../src/auth/entities';
import { createCorsOptions } from '../src/cors-options';
import { PrismaService } from '../src/data-access';
import { installMiddleware } from '../src/install-middleware';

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
    app.useGlobalPipes(new ValidationPipe());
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

  it('answers 429 after 5 failed logins for a username', async () => {
    const credentials = newCredentials();
    for (let i = 0; i < 5; i++) {
      await http().post('/login').send(credentials).expect(401);
    }

    const blocked = await http().post('/login').send(credentials).expect(429);

    const seconds = Number(blocked.get('Retry-After'));
    expect(seconds).toBeGreaterThan(0);
    expect(seconds).toBeLessThanOrEqual(15 * 60);
  });
});
