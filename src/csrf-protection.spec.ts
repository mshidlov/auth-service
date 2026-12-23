import { Body, Controller, Get, Module, Post } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { createCorsOptions, parseAllowedOrigins } from './cors-options';
import { installMiddleware } from './install-middleware';

const LISTED = 'https://app.example.com';
const SIBLING = 'https://blog.example.com';
const COOKIE = '__Host-access_token=jwt';

@Controller()
class ProbeController {
  @Get('probe')
  read() {
    return 'ok';
  }

  @Post('probe')
  change(@Body() body: unknown) {
    return { body };
  }
}

@Module({ controllers: [ProbeController] })
class ProbeModule {}

describe('csrfProtection', () => {
  let app: NestExpressApplication;

  beforeAll(async () => {
    app = await NestFactory.create<NestExpressApplication>(ProbeModule, {
      logger: false,
    });
    installMiddleware(
      app,
      false,
      createCorsOptions(LISTED, undefined),
      parseAllowedOrigins(LISTED),
    );
    await app.listen(0, '127.0.0.1');
  });

  afterAll(() => app.close());

  const post = (headers: Record<string, string>) =>
    request(app.getHttpServer()).post('/probe').set(headers);

  describe('a state-changing request with a token cookie', () => {
    it.each<[string, Record<string, string>]>([
      ['another site', { Origin: SIBLING, 'Sec-Fetch-Site': 'cross-site' }],
      [
        'a sibling subdomain',
        { Origin: SIBLING, 'Sec-Fetch-Site': 'same-site' },
      ],
      ['another site, in an old browser', { Origin: SIBLING }],
      ['an opaque origin', { Origin: 'null' }],
      ['a hidden origin', { 'Sec-Fetch-Site': 'cross-site' }],
    ])('is rejected from %s', async (_name, headers) => {
      for (const cookie of [COOKIE, '__Host-refresh_token=token']) {
        await post({ ...headers, Cookie: cookie }).expect(403);
      }
    });

    it.each<[string, Record<string, string>]>([
      ['a listed origin', { Origin: LISTED, 'Sec-Fetch-Site': 'same-site' }],
      [
        'its own origin, also when a proxy changed the Host',
        { Origin: SIBLING, 'Sec-Fetch-Site': 'same-origin' },
      ],
      [
        'its own origin, in an old browser',
        { Origin: 'https://auth.example.com', Host: 'auth.example.com' },
      ],
      ['a client that is not a browser', {}],
    ])('is accepted from %s', async (_name, headers) => {
      await post({ ...headers, Cookie: COOKIE }).expect(201);
    });
  });

  it('does not check the origin without a token cookie', async () => {
    await post({ Origin: SIBLING, Authorization: 'Bearer jwt' }).expect(201);
  });

  it('does not check the origin of a request that only reads', async () => {
    await request(app.getHttpServer())
      .get('/probe')
      .set({ Origin: SIBLING, Cookie: COOKIE })
      .expect(200);
  });

  it.each([
    'application/x-www-form-urlencoded',
    'multipart/form-data; boundary=x',
    'text/plain',
  ])('answers 415 for a %s body', async (type) => {
    await post({ 'Content-Type': type }).send('a=b').expect(415);
  });

  it('accepts JSON, and a request without a body', async () => {
    const res = await post({}).send({ a: 'b' }).expect(201);
    expect(res.body).toEqual({ body: { a: 'b' } });

    await post({ 'Content-Length': '0' }).expect(201);
    await post({
      'Content-Length': '0',
      'Content-Type': 'application/x-www-form-urlencoded',
    }).expect(201);
  });
});
