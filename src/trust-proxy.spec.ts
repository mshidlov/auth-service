import { Controller, Get, Ip, Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { parseTrustProxy } from './trust-proxy';

@Controller()
class IpController {
  @Get('ip')
  ip(@Ip() ip: string) {
    return ip;
  }
}

@Module({ controllers: [IpController] })
class IpModule {}

describe('parseTrustProxy', () => {
  it.each([undefined, '', ' , '])('trusts nothing for %p', (value) => {
    expect(parseTrustProxy(value)).toBe(false);
  });

  it.each([
    ['1', 1],
    [' 2 ', 2],
    ['10.0.0.1', ['10.0.0.1']],
    ['10.0.0.0/8, fd00::/8 ,::1', ['10.0.0.0/8', 'fd00::/8', '::1']],
    ['fc00::/7', ['fc00::/7']],
    ['10.0.0.1/32,::1/128', ['10.0.0.1/32', '::1/128']],
  ])('accepts %p', (value, expected) => {
    expect(parseTrustProxy(value)).toEqual(expected);
  });

  it.each([
    'true',
    'false',
    '*',
    'all',
    '0',
    '-1',
    '1.5',
    '11',
    '1,2',
    'proxy.example.com',
    'loopback',
    '10.0.0.1:80',
    '10.0.0.0/33',
    '10.0.0.0/',
    '10.0.0.0/8/8',
    '10.0.0.0/255.0.0.0',
    '0.0.0.0/0',
    '::/0',
    '0.0.0.0/1,128.0.0.0/1',
    '10.0.0.0/7',
    '::/1',
    'fc00::/6',
    '::1/129',
    '::ffff:0.0.0.0/96',
    '0:0:0:0:0:ffff:0:0/96',
    '10.0.0.1,true',
  ])('rejects %p', (value) => {
    expect(() => parseTrustProxy(value)).toThrow('TRUST_PROXY');
  });

  describe('as the Express setting', () => {
    let app: NestExpressApplication;

    afterEach(() => app.close());

    // The client sent 6.6.6.6 itself, the proxy added 203.0.113.9
    it.each([
      [undefined, '127.0.0.1'],
      ['1', '203.0.113.9'],
      ['127.0.0.0/8', '203.0.113.9'],
      ['10.0.0.0/8', '127.0.0.1'],
    ])('TRUST_PROXY=%p makes req.ip %s', async (value, expected) => {
      app = await NestFactory.create<NestExpressApplication>(IpModule, {
        logger: false,
      });
      app.set('trust proxy', parseTrustProxy(value));
      await app.listen(0, '127.0.0.1');

      const res = await request(app.getHttpServer())
        .get('/ip')
        .set('X-Forwarded-For', '6.6.6.6, 203.0.113.9');

      expect(res.text).toBe(expected);
    });
  });
});
