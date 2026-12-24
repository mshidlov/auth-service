import { randomBytes } from 'node:crypto';
import { AddressInfo, connect, createServer, Server, Socket } from 'node:net';
import { setTimeout as delay } from 'node:timers/promises';
import { FallbackRateLimitStore } from '../src/rate-limit/fallback-rate-limit.store';
import { createRateLimitStore } from '../src/rate-limit/rate-limit-store.factory';
import { RateLimit } from '../src/rate-limit/rate-limit.store';
import { RedisRateLimitStore } from '../src/rate-limit/redis-rate-limit.store';

const redisUrl = process.env.E2E_REDIS_URL;
if (!redisUrl) {
  throw new Error('E2E_REDIS_URL must point to a throwaway Redis database');
}

const LIMIT: RateLimit = { name: 'e2e outage', max: 1, windowMs: 60_000 };
const newKey = () => `e2e_${randomBytes(8).toString('hex')}`;

/** Stands between the store and Redis, so that a test can break the connection. */
class Relay {
  port = 0;
  private server: Server;
  private readonly sockets = new Set<Socket>();
  private readonly abandoned = new Set<Socket>();

  async open(): Promise<void> {
    const { hostname, port } = new URL(redisUrl);
    this.server = createServer((client) => {
      const redis = connect(Number(port || 6379), hostname);
      for (const [from, to] of [
        [client, redis],
        [redis, client],
      ]) {
        this.sockets.add(from);
        from.on('data', (data) => to.write(data));
        from.on('error', () => undefined);
        from.on('close', () => {
          this.sockets.delete(from);
          to.destroy();
        });
      }
    });
    await new Promise<void>((resolve) =>
      this.server.listen(this.port, '127.0.0.1', resolve),
    );
    this.port = (this.server.address() as AddressInfo).port;
  }

  async close(): Promise<void> {
    const closed = new Promise((resolve) => this.server.close(resolve));
    for (const socket of [...this.sockets, ...this.abandoned]) {
      socket.destroy();
    }
    await closed;
  }

  async freeze(): Promise<void> {
    this.sockets.forEach((socket) => socket.pause());
  }

  /** Only connections made from now on work, as when a dead host was replaced. */
  async abandon(): Promise<void> {
    this.sockets.forEach((socket) => this.abandoned.add(socket));
    this.sockets.clear();
  }

  async thaw(): Promise<void> {
    this.sockets.forEach((socket) => socket.resume());
  }
}

describe('Rate limits when Redis fails and comes back (e2e)', () => {
  const relay = new Relay();
  // Another instance, whose connection stays intact
  const other = new RedisRateLimitStore(redisUrl);
  let store: FallbackRateLimitStore;

  beforeAll(async () => {
    await relay.open();
    await other.connect();
    const url = new URL(redisUrl);
    url.hostname = '127.0.0.1';
    url.port = String(relay.port);
    store = (await createRateLimitStore({
      redisUrl: url.href,
    })) as FallbackRateLimitStore;
  });
  afterAll(async () => {
    store?.onApplicationShutdown();
    other.close();
    await relay.close();
  });

  const isBlocked = async (key: string) =>
    (await store.hit(LIMIT, key)).retryAfterMs > 0;
  /** Whether a hit of this instance counts for the other one too. */
  const isShared = async () => {
    const key = newKey();
    await store.hit(LIMIT, key);
    return (await other.hit(LIMIT, key)).retryAfterMs > 0;
  };

  it.each([
    ['closed and refused', () => relay.close(), () => relay.open()],
    ['frozen', () => relay.freeze(), () => relay.thaw()],
    ['dead and never closed', () => relay.freeze(), () => relay.abandon()],
  ])(
    'limits locally while the connection is %s, then shares again by itself',
    async (_name, fail, repair) => {
      expect(await isShared()).toBe(true);
      const blockedBefore = newKey();
      await other.hit(LIMIT, blockedBefore);

      await fail();
      const key = newKey();
      expect(await isBlocked(key)).toBe(false);
      expect(await isBlocked(key)).toBe(true);
      expect(await isShared()).toBe(false);

      await repair();
      const deadline = performance.now() + 25_000;
      while (!(await isShared()) && performance.now() < deadline) {
        await delay(250);
      }
      expect(await isShared()).toBe(true);
      // Redis kept its counters
      expect(await isBlocked(blockedBefore)).toBe(true);
    },
    40_000,
  );
});
