import { Controller, Get, INestApplication, Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import request from 'supertest';
import { createCorsOptions } from './cors-options';

@Controller()
class PingController {
  @Get('ping')
  ping() {
    return 'pong';
  }
}

@Module({ controllers: [PingController] })
class PingModule {}

describe('createCorsOptions', () => {
  describe('configuration', () => {
    it.each([undefined, '', ' , ', '*', '*,*'])(
      'refuses CORS_ORIGIN=%p in production',
      (value) => {
        expect(() => createCorsOptions(value, 'production')).toThrow(
          'CORS_ORIGIN must list the allowed origins',
        );
      },
    );

    it('accepts an explicit list in production', () => {
      expect(() =>
        createCorsOptions('https://app.example.com', 'production'),
      ).not.toThrow();
    });

    it.each([
      'app.example.com',
      'https://app.example.com/login',
      'https://*.example.com',
      'https://user@app.example.com',
      'https://app.example.com:port',
      'null',
      'https://app.example.com,*',
    ])('rejects %p, which could never match an origin', (value) => {
      expect(() => createCorsOptions(value, undefined)).toThrow(
        'is not a valid origin',
      );
    });
  });

  describe('responses', () => {
    let app: INestApplication;

    const start = async (corsOrigin?: string) => {
      app = await NestFactory.create(PingModule, { logger: false });
      app.enableCors(createCorsOptions(corsOrigin, undefined));
      await app.init();
    };

    const get = (origin: string) =>
      request(app.getHttpServer()).get('/ping').set('Origin', origin);

    const preflight = (origin: string) =>
      request(app.getHttpServer())
        .options('/ping')
        .set('Origin', origin)
        .set('Access-Control-Request-Method', 'POST');

    afterEach(() => app.close());

    it('never combines the wildcard with credentials', async () => {
      await start();

      for (const send of [get, preflight]) {
        const { headers } = await send('https://evil.example');
        expect(headers['access-control-allow-origin']).toBe('*');
        expect(headers).not.toHaveProperty('access-control-allow-credentials');
      }
    });

    it.each([
      'https://app.example.com',
      'https://admin.example.com',
      'http://localhost:3000',
      'capacitor://localhost',
    ])('allows the listed origin %s with credentials', async (origin) => {
      await start(
        'https://app.example.com, https://Admin.example.com:443/ ,http://localhost:3000,capacitor://localhost',
      );

      for (const send of [get, preflight]) {
        const { headers } = await send(origin);
        expect(headers['access-control-allow-origin']).toBe(origin);
        expect(headers['access-control-allow-credentials']).toBe('true');
        expect(headers['vary']).toContain('Origin');
      }
    });

    it('sends neither header to an origin that is not listed', async () => {
      await start('https://app.example.com');

      for (const send of [get, preflight]) {
        const { headers } = await send('https://evil.example');
        expect(headers).not.toHaveProperty('access-control-allow-origin');
        expect(headers).not.toHaveProperty('access-control-allow-credentials');
        // Without this a cache could serve the response to a listed origin.
        expect(headers['vary']).toContain('Origin');
      }
    });
  });
});
