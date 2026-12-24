import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { EmailController } from './email.controller';
import { EmailService } from './email.service';
import { createCorsOptions } from '../cors-options';
import { installMiddleware } from '../install-middleware';
import { createValidationPipe } from '../validation-pipe';

describe('EmailController', () => {
  const service = {
    checkVerificationToken: jest.fn(),
    verifyEmail: jest.fn(),
  };
  let app: NestExpressApplication;

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      controllers: [EmailController],
      providers: [{ provide: EmailService, useValue: service }],
    }).compile();
    app = module.createNestApplication<NestExpressApplication>({
      logger: false,
    });
    // As in main.ts: the pages must keep their own headers behind the global ones
    installMiddleware(app, false, createCorsOptions(undefined, undefined), []);
    app.useGlobalPipes(createValidationPipe());
    await app.init();
  });

  afterAll(() => app?.close());

  const path = '/user/1/email/5/verify/the-token';
  // With no-referrer, the default for other responses, a browser sends the
  // form with "Origin: null". The CSRF check refuses that from a signed-in
  // user, unless the browser also sends Sec-Fetch-Site (older ones do not)
  const pageHeaders = {
    'cache-control': 'no-store',
    'content-security-policy':
      "default-src 'none'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
    'referrer-policy': 'same-origin',
  };

  it('shows a confirmation page without verifying the email', async () => {
    const response = await request(app.getHttpServer())
      .get(path)
      .expect(200)
      .expect('Content-Type', /html/);

    expect(response.headers).toMatchObject(pageHeaders);
    expect(response.text).toContain('<form method="post">');
    expect(service.checkVerificationToken).toHaveBeenCalledWith(
      1,
      5,
      'the-token',
    );
    expect(service.verifyEmail).not.toHaveBeenCalled();
  });

  it('verifies the email when the form of that page is sent', async () => {
    const response = await request(app.getHttpServer()).post(path).expect(200);

    expect(response.headers).toMatchObject(pageHeaders);
    expect(response.text).toContain('Email address verified');
    expect(service.verifyEmail).toHaveBeenCalledWith(1, 5, 'the-token');
  });
});
