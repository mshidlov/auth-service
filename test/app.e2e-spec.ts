import { randomBytes } from 'node:crypto';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import cookieParser from 'cookie-parser';
import request from 'supertest';
import { App } from 'supertest/types';
import { AppModule } from '../src/app.module';
import { LoginResponse } from '../src/auth/entities';
import { PrismaService } from '../src/data-access';

describe('Auth service (e2e)', () => {
  let app: INestApplication<App>;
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

    app = moduleFixture.createNestApplication<INestApplication<App>>();
    // The same request handling as in main.ts
    app.use(cookieParser());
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
    `access_token=${session.access_token}; refresh_token=${session.refresh_token}`;

  it('signs up a user, whose access token then reads that user', async () => {
    const { username, session } = await signup();

    const response = await http()
      .get(`/user/${session.user.id}`)
      .auth(session.access_token, { type: 'bearer' })
      .expect(200);

    expect(response.body).toMatchObject({ id: session.user.id, username });
  });

  it('sets the token cookies as HttpOnly and Secure', async () => {
    const response = await http()
      .post('/signup')
      .send(newCredentials())
      .expect(201);

    const setCookies = response.get('Set-Cookie');
    for (const name of ['access_token', 'refresh_token']) {
      const cookie = setCookies.find((it) => it.startsWith(`${name}=`));
      expect(cookie).toMatch(/; HttpOnly/);
      expect(cookie).toMatch(/; Secure/);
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
      .get('/refresh')
      .set('Cookie', cookies(session))
      .expect(200);
    const current = refreshed.body as LoginResponse;

    await http()
      .get(`/user/${session.user.id}`)
      .set('Cookie', cookies(current))
      .expect(200);
    await http()
      .get(`/logout/${session.user.id}`)
      .set('Cookie', cookies(current))
      .expect(200);
    await http().get('/refresh').set('Cookie', cookies(current)).expect(401);
  });
});
