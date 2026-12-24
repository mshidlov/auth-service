import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { JwtGuard } from '../auth/guards';
import { EmailController } from '../email/email.controller';
import { EmailService } from '../email/email.service';
import { PasswordController } from '../password/password.controller';
import { PasswordService } from '../password/password.service';

// The route parameters match real URLs and reach the handlers, in order.
describe('IntParam in the email and password routes', () => {
  const emailService = {
    createEmail: jest.fn(),
    getEmail: jest.fn(),
    getEmails: jest.fn(),
    deleteEmail: jest.fn(),
    checkVerificationToken: jest.fn(),
    verifyEmail: jest.fn(),
  };
  const passwordService = { updatePassword: jest.fn() };
  const caller = { id: 1, account: 10 };
  let app: INestApplication;

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      controllers: [EmailController, PasswordController],
      providers: [
        { provide: EmailService, useValue: emailService },
        { provide: PasswordService, useValue: passwordService },
      ],
    })
      .overrideGuard(JwtGuard)
      .useValue({
        canActivate: (context) => {
          context.switchToHttp().getRequest().user = caller;
          return true;
        },
      })
      .compile();
    app = module.createNestApplication({ logger: false });
    await app.init();
  });

  afterAll(() => app?.close());

  it.each([
    ['post', '/user/5/email', emailService.createEmail, [caller, 5, {}]],
    ['get', '/user/5/email', emailService.getEmails, [5, 10]],
    ['get', '/user/5/email/7', emailService.getEmail, [5, 10, 7]],
    ['delete', '/user/5/email/7', emailService.deleteEmail, [5, 10, 7]],
    [
      'get',
      '/user/5/email/7/verify/t',
      emailService.checkVerificationToken,
      [5, 7, 't'],
    ],
    ['post', '/user/5/email/7/verify/t', emailService.verifyEmail, [5, 7, 't']],
    [
      'put',
      '/user/5/password',
      passwordService.updatePassword,
      [caller, 5, {}],
    ],
  ])('%s %s passes the ids to the service', async (method, path, fn, args) => {
    const response = await request(app.getHttpServer())[method](path).send({});
    expect(response.status).toBeLessThan(300);
    expect(fn).toHaveBeenCalledWith(...args);
  });
});
