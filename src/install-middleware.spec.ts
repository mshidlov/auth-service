import { Controller, Get, Module, Post, Req } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Request } from 'express';
import request from 'supertest';
import { createCorsOptions, parseAllowedOrigins } from './cors-options';
import { installMiddleware } from './install-middleware';
import { requestLogPrefix } from './logging/request-context';

@Controller()
class ProbeController {
  @Get('probe')
  probe(@Req() req: Request) {
    return { prefix: requestLogPrefix(), cookies: req.cookies as unknown };
  }

  @Post('probe')
  accept() {
    return 'ok';
  }
}

@Module({ controllers: [ProbeController] })
class ProbeModule {}

describe('installMiddleware', () => {
  let app: NestExpressApplication;

  const start = async (trustProxy: false | number) => {
    app = await NestFactory.create<NestExpressApplication>(ProbeModule, {
      logger: false,
    });
    installMiddleware(
      app,
      trustProxy,
      createCorsOptions('https://app.example.com', undefined),
      parseAllowedOrigins('https://app.example.com'),
    );
    await app.listen(0, '127.0.0.1');
    return request(app.getHttpServer());
  };

  afterEach(() => app.close());

  it.each([
    [false as const, '127.0.0.1'],
    [1, '203.0.113.9'],
  ])('with trust proxy %p logs the address %s', async (trustProxy, ip) => {
    const server = await start(trustProxy);

    const res = await server
      .get('/probe')
      .set('Cookie', 'name=value')
      .set('X-Forwarded-For', '203.0.113.9');

    expect(res.body).toEqual({
      prefix: `request=${res.headers['x-request-id']} ip=${ip} user=- `,
      cookies: { name: 'value' },
    });
  });

  it('gives an id to requests that a later middleware answers', async () => {
    const server = await start(false);

    const preflight = await server
      .options('/probe')
      .set('Origin', 'https://app.example.com')
      .set('Access-Control-Request-Method', 'POST')
      .expect(204);
    const malformed = await server
      .post('/probe')
      .set('Content-Type', 'application/json')
      .send('{')
      .expect(400);

    for (const { headers } of [preflight, malformed]) {
      expect(headers['x-request-id']).toMatch(/^[0-9a-f-]{36}$/);
    }
  });
});
