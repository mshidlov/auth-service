import { Controller, Get, Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { setupApiDocs } from './api-docs';

@Controller()
class ProbeController {
  @Get('probe')
  probe() {
    return 'ok';
  }
}

@Module({ controllers: [ProbeController] })
class ProbeModule {}

describe('setupApiDocs', () => {
  let app: NestExpressApplication;

  const start = async (nodeEnv: string | undefined) => {
    app = await NestFactory.create<NestExpressApplication>(ProbeModule, {
      logger: false,
    });
    setupApiDocs(app, nodeEnv);
    await app.init();
    return request(app.getHttpServer());
  };

  afterEach(() => app.close());

  it.each([undefined, 'development', 'test'])(
    'serves the documentation with NODE_ENV %p',
    async (nodeEnv) => {
      const server = await start(nodeEnv);

      await server.get('/api').expect(200).expect('Content-Type', /html/);
      const specification = await server.get('/api-json').expect(200);

      expect(specification.body).toHaveProperty(['paths', '/probe']);
    },
  );

  it('serves no documentation in production', async () => {
    const server = await start('production');

    await server.get('/api').expect(404);
    await server.get('/api-json').expect(404);
    await server.get('/api-yaml').expect(404);
    await server.get('/probe').expect(200);
  });
});
