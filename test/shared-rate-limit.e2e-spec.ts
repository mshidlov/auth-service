import { randomBytes, randomInt } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { ValidationPipe } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { createCorsOptions } from '../src/cors-options';
import { PrismaService } from '../src/data-access';
import { installMiddleware } from '../src/install-middleware';
import { RateLimit } from '../src/rate-limit/rate-limit.store';
import { RedisRateLimitStore } from '../src/rate-limit/redis-rate-limit.store';

const redisUrl = process.env.E2E_REDIS_URL;
if (!redisUrl) {
  throw new Error('E2E_REDIS_URL must point to a throwaway Redis database');
}

// Counters outlive a test run, so every test needs keys of its own
const newName = () => `e2e_${randomBytes(8).toString('hex')}`;
const newAddress = () =>
  `10.${randomInt(256)}.${randomInt(256)}.${randomInt(256)}`;

describe('RedisRateLimitStore (e2e)', () => {
  const stores = [
    new RedisRateLimitStore(redisUrl),
    new RedisRateLimitStore(redisUrl),
  ];
  const [one, other] = stores;
  const limit = (max: number, windowMs = 60_000): RateLimit => ({
    name: 'e2e test',
    max,
    windowMs,
  });

  beforeAll(() => Promise.all(stores.map((store) => store.connect())));
  afterAll(() => stores.forEach((store) => store.close()));

  it('allows exactly the limit to parallel hits of two instances', async () => {
    const key = newName();
    const hits = await Promise.all(
      Array.from({ length: 100 }, (_, i) => stores[i % 2].hit(limit(7), key)),
    );

    expect(hits.filter((it) => it.retryAfterMs === 0)).toHaveLength(7);
    for (const { retryAfterMs, window } of hits) {
      expect(retryAfterMs).toBeLessThanOrEqual(60_000);
      expect(Boolean(window)).toBe(retryAfterMs === 0);
    }
  });

  it('accepts hits again after the window, which blocked hits do not extend', async () => {
    const key = newName();
    const short = limit(1, 2000);
    await one.hit(short, key);
    await delay(300);
    const { retryAfterMs } = await other.hit(short, key);
    expect(retryAfterMs).toBeGreaterThan(0);
    expect(retryAfterMs).toBeLessThanOrEqual(1700);

    await delay(retryAfterMs + 50);
    expect((await other.hit(short, key)).retryAfterMs).toBe(0);
  });

  it('takes back a hit only in the window it was counted in', async () => {
    const key = newName();
    const { window } = await one.hit(limit(1), key);
    await other.release(limit(1), key, 'another window');
    expect((await one.hit(limit(1), key)).retryAfterMs).toBeGreaterThan(0);

    await other.release(limit(1), key, window);
    expect((await one.hit(limit(1), key)).retryAfterMs).toBe(0);
  });

  it('clears a counter', async () => {
    const key = newName();
    await one.hit(limit(1), key);
    await other.clear(limit(1), key);

    expect((await one.hit(limit(1), key)).retryAfterMs).toBe(0);
  });
});

describe('Two instances with REDIS_URL (e2e)', () => {
  const instances: { app: NestExpressApplication; prisma: PrismaService }[] =
    [];

  beforeAll(async () => {
    process.env.REDIS_URL = redisUrl;
    for (let i = 0; i < 2; i++) {
      const prisma = new PrismaService();
      const module = await Test.createTestingModule({ imports: [AppModule] })
        .overrideProvider(PrismaService)
        .useValue(prisma)
        .compile();
      const app = module.createNestApplication<NestExpressApplication>();
      instances.push({ app, prisma });
      // One proxy, so that the tests can choose the client address
      installMiddleware(app, 1, createCorsOptions(undefined, undefined), []);
      app.useGlobalPipes(new ValidationPipe());
      await app.listen(0, '127.0.0.1');
    }
  });
  afterAll(async () => {
    for (const { app, prisma } of instances) {
      await app.close();
      await prisma.$disconnect();
    }
  });

  const post = (instance: number, path: string, address: string, body = {}) =>
    request(instances[instance].app.getHttpServer())
      .post(path)
      .set('X-Forwarded-For', address)
      .send(body);

  it('allow 5 failed logins together, not 5 each', async () => {
    const credentials = { username: newName(), password: 'wrong' };
    const address = newAddress();
    const answers = await Promise.all(
      Array.from({ length: 16 }, (_, i) =>
        post(i % 2, '/login', address, credentials),
      ),
    );

    const statuses = answers.map((it) => it.status);
    expect(statuses.filter((it) => it === 401)).toHaveLength(5);
    expect(statuses.filter((it) => it === 429)).toHaveLength(11);
  });

  it('forget the failures of both after a successful login on one', async () => {
    const address = newAddress();
    const credentials = {
      username: newName(),
      password: `Aa1!${randomBytes(12).toString('hex')}`,
    };
    const wrong = { ...credentials, password: 'wrong' };
    await post(0, '/signup', address, credentials).expect(201);
    for (let i = 0; i < 4; i++) {
      await post(0, '/login', address, wrong).expect(401);
    }
    await post(1, '/login', address, credentials).expect(201);

    for (let i = 0; i < 5; i++) {
      await post(i % 2, '/login', address, wrong).expect(401);
    }
    await post(0, '/login', address, credentials).expect(429);
    await post(1, '/login', address, credentials).expect(429);
  });

  it('share the limits per address', async () => {
    const address = newAddress();
    for (let i = 0; i < 30; i++) {
      await post(i % 2, '/refresh', address).expect(401);
    }

    await post(0, '/refresh', address).expect(429);
    await post(1, '/refresh', address).expect(429);
  });
});
