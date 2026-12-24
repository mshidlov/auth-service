import { randomBytes } from 'node:crypto';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { LoginResponse } from '../src/auth/entities';
import { createCorsOptions } from '../src/cors-options';
import { PrismaService } from '../src/data-access';
import { EmailAddressDto } from '../src/email/entities';
import { installMiddleware } from '../src/install-middleware';
import { createValidationPipe } from '../src/validation-pipe';
import { MailingService } from '../src/notifications/mailing.service';

const unique = () => randomBytes(8).toString('hex');
const newPassword = () => `Aa1!${unique()}`;

interface User {
  id: number;
  username: string;
  password: string;
  session: LoginResponse;
}

describe('Email and password routes (e2e)', () => {
  const sendVerificationEmail = jest.fn();
  const sendResetPassword = jest.fn();
  let app: NestExpressApplication;
  let prisma: PrismaService;

  beforeAll(async () => {
    prisma = new PrismaService();
    const moduleFixture = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(PrismaService)
      .useValue(prisma)
      .overrideProvider(MailingService)
      .useValue({ sendVerificationEmail, sendResetPassword })
      .compile();
    app = moduleFixture.createNestApplication<NestExpressApplication>();
    installMiddleware(app, false, createCorsOptions(undefined, undefined), []);
    app.useGlobalPipes(createValidationPipe());
    await app.init();
  });

  beforeEach(() => jest.clearAllMocks());

  afterAll(async () => {
    await app?.close();
    await prisma?.$disconnect();
  });

  const http = () => request(app.getHttpServer());
  const lastLink = (send: jest.Mock) =>
    new URL((send.mock.lastCall as string[])[2]);

  /** Signs up a user who may do everything to users of their own account. */
  async function signup(): Promise<User> {
    const credentials = {
      username: `e2e_${unique()}`,
      password: newPassword(),
    };
    const created = await http().post('/signup').send(credentials).expect(201);
    const { id } = (created.body as LoginResponse).user;
    const { roleId } = await prisma.user_role.findFirst({
      where: { userId: BigInt(id) },
    });
    for (const privilege of ['R', 'U', 'D'] as const) {
      await prisma.role_permission.create({
        data: {
          role: { connect: { id: roleId } },
          permission: {
            create: { name: `e2e ${privilege}`, resource: 'user', privilege },
          },
        },
      });
    }
    const login = await http().post('/login').send(credentials).expect(201);
    return { ...credentials, id, session: login.body as LoginResponse };
  }

  const addEmail = (user: User, userId: number, email: string) =>
    http()
      .post(`/user/${userId}/email`)
      .auth(user.session.access_token, { type: 'bearer' })
      .send({ email });

  const login = (username: string, password: string) =>
    http().post('/login').send({ username, password });

  const forgot = (email: string) =>
    http().post('/user/password/forgot').send({ email }).expect(200);

  const reset = (token: string, password: string) =>
    http().post('/user/password/reset').send({ token, newPassword: password });

  async function addVerifiedEmail(user: User) {
    const email = `${unique()}@mail.test`;
    const response = await addEmail(user, user.id, email).expect(201);
    await http().post(lastLink(sendVerificationEmail).pathname).expect(200);
    return { email, emailId: (response.body as EmailAddressDto).id };
  }

  it('verifies an email only when the page behind the link is confirmed', async () => {
    const user = await signup();
    const email = `${unique()}@mail.test`;
    const response = await addEmail(user, user.id, email).expect(201);
    const path = `/user/${user.id}/email/${(response.body as EmailAddressDto).id}`;
    const isVerified = async () => {
      const current = await http()
        .get(path)
        .auth(user.session.access_token, { type: 'bearer' })
        .expect(200);
      return (current.body as EmailAddressDto).isVerified;
    };
    const link = lastLink(sendVerificationEmail).pathname;

    await http().get(link).expect(200);
    expect(await isVerified()).toBe(false);
    // What a browser sends for the form on the page
    await http()
      .post(link)
      .set('Content-Type', 'application/x-www-form-urlencoded')
      .set('Content-Length', '0')
      .expect(200);
    expect(await isVerified()).toBe(true);
  });

  it('keeps users away from the emails of others', async () => {
    const owner = await signup();
    const other = await signup();
    const { email, emailId } = await addVerifiedEmail(owner);
    const { access_token } = other.session;

    await addEmail(other, owner.id, `${unique()}@mail.test`).expect(403);
    await addEmail(other, other.id, email).expect(409);
    for (const path of [
      `/user/${owner.id}/email`,
      `/user/${owner.id}/email/${emailId}`,
      `/user/${other.id}/email/${emailId}`,
    ]) {
      await http().get(path).auth(access_token, { type: 'bearer' }).expect(404);
    }
    await http()
      .delete(`/user/${other.id}/email/${emailId}`)
      .auth(access_token, { type: 'bearer' })
      .expect(404);
    await http()
      .delete(`/user/${owner.id}/email/${emailId}`)
      .auth(owner.session.access_token, { type: 'bearer' })
      .expect(200);
  });

  it('resets a forgotten password once per link and ends the sessions', async () => {
    const user = await signup();
    const { email } = await addVerifiedEmail(user);
    await forgot(email);
    const token = lastLink(sendResetPassword).searchParams.get('identity');
    const password = newPassword();

    await reset(user.session.access_token, password).expect(401);
    await reset(token, user.password).expect(409);
    await reset(token, password).expect(200);
    await reset(token, newPassword()).expect(401);

    await login(user.username, user.password).expect(401);
    await login(user.username, password).expect(201);
    await http()
      .get(`/user/${user.id}`)
      .auth(user.session.access_token, { type: 'bearer' })
      .expect(401);
    await http()
      .post('/refresh')
      .set('Authorization', `Bearer ${user.session.access_token}`)
      .set('x-refresh-token', user.session.refresh_token)
      .expect(401);
  });

  it('keeps to the email limit when requests come in together', async () => {
    const user = await signup();
    const responses = await Promise.all(
      Array.from({ length: 8 }, () =>
        addEmail(user, user.id, `${unique()}@mail.test`),
      ),
    );
    const added = responses.filter(({ status }) => status === 201);
    expect(added).toHaveLength(5);
    expect(
      added.filter(({ body }) => (body as EmailAddressDto).isPrimary),
    ).toHaveLength(1);
  });

  it('sends no reset link to an unknown or unverified address', async () => {
    const user = await signup();
    const email = `${unique()}@mail.test`;
    await addEmail(user, user.id, email).expect(201);

    await forgot(email);
    await forgot(`${unique()}@mail.test`);

    expect(sendResetPassword).not.toHaveBeenCalled();
  });

  it('changes the password of the caller only', async () => {
    const user = await signup();
    const other = await signup();
    const password = newPassword();
    const update = (userId: number, oldPassword: string) =>
      http()
        .put(`/user/${userId}/password`)
        .auth(user.session.access_token, { type: 'bearer' })
        .send({ oldPassword, newPassword: password });

    await update(other.id, other.password).expect(403);
    await update(user.id, 'wrong').expect(403);
    await update(user.id, user.password).expect(200);
    await login(user.username, password).expect(201);
  });

  it('stores a name as long as its column, and answers 400 to a longer one', async () => {
    const user = await signup();
    const update = (firstName: string) =>
      http()
        .put(`/user/${user.id}`)
        .auth(user.session.access_token, { type: 'bearer' })
        .send({ firstName, lastName: 'Doe' });
    const longest = '😀'.repeat(191);

    const stored = await update(longest).expect(200);
    expect(stored.body).toMatchObject({ firstName: longest });
    await update('a'.repeat(192)).expect(400);
    // MaxLength takes each pair for one character, the column for two
    await update('a\uFE0F'.repeat(96)).expect(400);
  });
});
