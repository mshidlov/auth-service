import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import type { App } from 'supertest/types';
import { JwtGuard } from '../auth/guards';
import { PasswordController } from './password.controller';
import { PasswordService } from './password.service';
import { createValidationPipe } from '../validation-pipe';

const STRONG = 'Str0ng-passphrase!';

describe('PasswordController', () => {
  const service = {
    forgotPassword: jest.fn(),
    resetPassword: jest.fn(async () => ({ userId: 1 })),
    updatePassword: jest.fn(),
  };
  let app: INestApplication<App>;

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      controllers: [PasswordController],
      providers: [{ provide: PasswordService, useValue: service }],
    })
      .overrideGuard(JwtGuard)
      .useValue({
        canActivate: () => true,
      })
      .compile();
    app = module.createNestApplication({ logger: false });
    app.useGlobalPipes(createValidationPipe());
    await app.init();
  });

  beforeEach(() => jest.clearAllMocks());
  afterAll(() => app?.close());

  it('answers 200 without a body to a forgotten password', async () => {
    const response = await request(app.getHttpServer())
      .post('/user/password/forgot')
      .send({ email: 'jane@mail.test' })
      .expect(200);
    expect(response.text).toBe('');
  });

  it.each([
    ['no new password', { token: 't' }],
    ['a weak password', { token: 't', newPassword: 'weak' }],
    ['no token', { newPassword: STRONG }],
  ])('answers 400 to a reset with %s', async (_name, body) => {
    await request(app.getHttpServer())
      .post('/user/password/reset')
      .send(body)
      .expect(400);
    expect(service.resetPassword).not.toHaveBeenCalled();
  });

  it.each([
    ['no new password', { oldPassword: 'x' }],
    ['a weak password', { oldPassword: 'x', newPassword: 'weak' }],
    ['no old password', { newPassword: STRONG }],
    ['an object as old password', { oldPassword: {}, newPassword: STRONG }],
  ])('answers 400 to an update with %s', async (_name, body) => {
    await request(app.getHttpServer())
      .put('/user/1/password')
      .send(body)
      .expect(400);
    expect(service.updatePassword).not.toHaveBeenCalled();
  });
});
