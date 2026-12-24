import { Controller, Get, INestApplication, UseGuards } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { sign as signJwt, SignOptions } from 'jsonwebtoken';
import request from 'supertest';
import type { App } from 'supertest/types';
import { AuthenticationRepository } from '../auth/authentication.repository';
import { RequirePermissions } from '../auth/decorators';
import { PrivilegeEnum } from '../auth/entities';
import { JwtGuard } from '../auth/guards';
import { JwtStrategy } from '../auth/strategies/jwt.strategy';
import { TOKEN_ISSUER, TokenPurpose } from '../auth/token-purpose';
import { PrismaService } from '../data-access';
import { UserModule } from './user.module';
import { UserService } from './user.service';

const SECRET = 'unit-test-secret';

const sign = (claims: string | object, secret: string, options?: SignOptions) =>
  signJwt(
    claims,
    secret,
    options ?? { issuer: TOKEN_ISSUER, audience: TokenPurpose.ACCESS },
  );

@UseGuards(JwtGuard)
@Controller('guarded')
class GuardedController {
  @Get()
  @RequirePermissions(
    { resource: 'user', privilege: PrivilegeEnum.READ },
    { resource: 'user', privilege: PrivilegeEnum.UPDATE },
  )
  get() {
    return 'ok';
  }
}

describe('user authorization', () => {
  const originalSecret = process.env.JWT_SECRET;
  const active = { isBlocked: false, isDeleted: false, tokenVersion: 0 };
  const rows = [
    { id: 1n, accountId: 10n, ...active },
    { id: 2n, accountId: 10n, ...active },
    { id: 3n, accountId: 20n, ...active },
  ];
  // Like Prisma, ignores filters whose value is undefined
  type Where = Record<string, unknown>;
  const find = (where: Where) =>
    rows.find((row) =>
      Object.entries(where).every(
        ([key, value]) => value === undefined || row[key] == value,
      ),
    ) ?? null;
  const update = jest.fn(async ({ where }: { where: Where }) => find(where));
  let app: INestApplication<App>;

  const get = (path: string, claims?: object) => {
    const req = request(app.getHttpServer()).get(path);
    return claims
      ? req.set('Authorization', `Bearer ${sign(claims, SECRET)}`)
      : req;
  };
  const claims = (permissions: unknown[] = []) => ({
    id: 1,
    account: 10,
    roles: [],
    permissions,
  });

  beforeAll(async () => {
    process.env.JWT_SECRET = SECRET;
    const module = await Test.createTestingModule({
      imports: [UserModule],
      controllers: [GuardedController],
      providers: [JwtStrategy, AuthenticationRepository, PrismaService],
    })
      .overrideProvider(PrismaService)
      .useValue({
        user: {
          findUnique: async ({ where }: { where: Where }) => find(where),
          update,
        },
      })
      .compile();
    app = module.createNestApplication({ logger: false });
    await app.init();
  });

  afterAll(async () => {
    await app?.close();
    if (originalSecret === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = originalSecret;
  });

  describe('revocation', () => {
    afterEach(() => Object.assign(rows[0], active));

    it.each([
      ['blocked', { isBlocked: true }],
      ['deleted', { isDeleted: true }],
      ['logged out', { tokenVersion: 1 }],
    ])('rejects the token of a %s user', async (_name, state) => {
      const token = { ...claims(), version: 0 };
      await get('/user/2', token).expect(200);

      Object.assign(rows[0], state);

      await get('/user/2', token).expect(401);
    });

    it('rejects the token of a user who no longer exists', async () => {
      await get('/user/2', { ...claims(), id: 99, version: 0 }).expect(401);
    });

    it('accepts a token without a version until the first logout', async () => {
      await get('/user/2', claims()).expect(200);

      rows[0].tokenVersion = 1;

      await get('/user/2', claims()).expect(401);
      await get('/user/2', { ...claims(), version: 1 }).expect(200);
    });

    it('rejects a version that is not a number', async () => {
      await get('/user/2', { ...claims(), version: '0' }).expect(401);
    });
  });

  describe('@RequirePermissions', () => {
    it.each([
      ['all required privileges', [{ r: 'user', p: ['R', 'U'] }], 200],
      ['only some of the privileges', [{ r: 'user', p: ['R'] }], 403],
      ['another resource', [{ r: 'role', p: ['R', 'U'] }], 403],
      ['no permissions', [], 403],
    ])('token with %s', async (_name, permissions, status) => {
      await get('/guarded', claims(permissions)).expect(status);
    });

    it.each([
      ['permissions', { id: 1, account: 10, roles: [] }],
      ['account', { id: 1, roles: [], permissions: [] }],
      ['a numeric id', { ...claims(), id: '1' }],
      ['well-formed permissions', claims([{ r: 'user', p: 'RU' }])],
      ['object permissions', claims([null])],
    ])('rejects a token without %s', async (_name, payload) => {
      await get('/guarded', payload).expect(401);
    });

    it.each<[string, string | object, SignOptions]>([
      ['no issuer or audience', claims(), {}],
      ['no audience', claims(), { issuer: TOKEN_ISSUER }],
      [
        'another issuer',
        claims(),
        { issuer: 'other', audience: TokenPurpose.ACCESS },
      ],
      [
        'the password-reset audience',
        claims(),
        { issuer: TOKEN_ISSUER, audience: TokenPurpose.PASSWORD_RESET },
      ],
      [
        'another algorithm',
        claims(),
        {
          issuer: TOKEN_ISSUER,
          audience: TokenPurpose.ACCESS,
          algorithm: 'HS512',
        },
      ],
      ['a bare string payload', '1', {}],
    ])('rejects a token with %s', async (_name, payload, options) => {
      await request(app.getHttpServer())
        .get('/user/1')
        .set('Authorization', `Bearer ${sign(payload, SECRET, options)}`)
        .expect(401);
    });

    it('rejects a request without a token', async () => {
      await get('/guarded').expect(401);
    });

    it.each(['put', 'delete'] as const)(
      'is enforced on %s /user',
      async (method) => {
        const token = sign(claims([{ r: 'user', p: ['R'] }]), SECRET);
        await request(app.getHttpServer())
          [method]('/user/1')
          .set('Authorization', `Bearer ${token}`)
          .expect(403);
      },
    );
  });

  describe('GET /user/:id', () => {
    it.each([
      ['the caller', 1],
      ['a user in the same account', 2],
    ])('returns %s', async (_name, id) => {
      const { body } = await get(`/user/${id}`, claims()).expect(200);
      expect(body).toMatchObject({ id, accountId: 10 });
    });

    it('answers 404 for a user in another account', async () => {
      await get('/user/3', claims()).expect(404);
    });

    it('rejects a token that has no account', async () => {
      await get('/user/1', { id: 1 }).expect(401);
    });

    it('answers 400 for an id that is not a number', async () => {
      await get('/user/abc', claims()).expect(400);
    });
  });

  describe.each([
    ['put', 'U'],
    ['delete', 'D'],
  ] as const)('%s /user/:userId', (method, privilege) => {
    const dto = { firstName: 'A', lastName: 'B' };
    const send = (id: string) =>
      request(app.getHttpServer())
        [method](`/user/${id}`)
        .set(
          'Authorization',
          `Bearer ${sign(claims([{ r: 'user', p: [privilege] }]), SECRET)}`,
        )
        .send(dto);

    beforeEach(() => update.mockClear());

    it('answers 400 for an id that is not a number', async () => {
      await send('abc').expect(400);
      expect(update).not.toHaveBeenCalled();
    });

    if (method === 'put') {
      it('updates the user named in the URL', async () => {
        const { body } = await send('2').expect(200);
        expect(body).toMatchObject({ id: 2, accountId: 10 });
        expect(update).toHaveBeenCalledWith({
          where: { id: 2, accountId: 10n, isDeleted: false },
          data: dto,
        });
      });

      it('answers 404 for a user in another account', async () => {
        await send('3').expect(404);
        expect(update).not.toHaveBeenCalled();
      });
    } else {
      it('reaches the handler, which is not implemented yet', async () => {
        await send('2').expect(501);
      });
    }
  });

  describe('updateUser', () => {
    const dto = { firstName: 'A', lastName: 'B' };

    beforeEach(() => update.mockClear());

    it('updates a user in the same account', async () => {
      await expect(
        app.get(UserService).updateUser(2, 10, dto),
      ).resolves.toMatchObject({ id: 2 });
      expect(update).toHaveBeenCalledWith({
        where: { id: 2, accountId: 10n, isDeleted: false },
        data: dto,
      });
    });

    it('does not touch a user in another account', async () => {
      await expect(
        app.get(UserService).updateUser(3, 10, dto),
      ).rejects.toMatchObject({ status: 404 });
      expect(update).not.toHaveBeenCalled();
    });
  });
});
