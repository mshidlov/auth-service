import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import type { App } from 'supertest/types';
import { EmailController } from './email.controller';
import { EmailService } from './email.service';
import { createValidationPipe } from '../validation-pipe';

describe('EmailController', () => {
  const service = {
    checkVerificationToken: jest.fn(),
    verifyEmail: jest.fn(),
  };
  let app: INestApplication<App>;

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      controllers: [EmailController],
      providers: [{ provide: EmailService, useValue: service }],
    }).compile();
    app = module.createNestApplication({ logger: false });
    app.useGlobalPipes(createValidationPipe());
    await app.init();
  });

  afterAll(() => app?.close());

  const path = '/user/1/email/5/verify/the-token';

  it('shows a confirmation page without verifying the email', async () => {
    const response = await request(app.getHttpServer())
      .get(path)
      .expect(200)
      .expect('Content-Type', /html/)
      .expect('Cache-Control', 'no-store')
      .expect('Content-Security-Policy', /frame-ancestors 'none'/);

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

    expect(response.text).toContain('Email address verified');
    expect(service.verifyEmail).toHaveBeenCalledWith(1, 5, 'the-token');
  });
});
