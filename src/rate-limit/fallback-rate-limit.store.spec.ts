import { Logger } from '@nestjs/common';
import { FallbackRateLimitStore } from './fallback-rate-limit.store';
import { createRateLimitStore } from './rate-limit-store.factory';
import {
  MemoryRateLimitStore,
  RateLimit,
  RateLimitHit,
} from './rate-limit.store';

const LIMIT: RateLimit = { name: 'test', max: 2, windowMs: 60_000 };

describe('FallbackRateLimitStore', () => {
  let now: number;
  let down: boolean;
  let error: jest.SpyInstance;
  let log: jest.SpyInstance;
  let shared: MemoryRateLimitStore;
  let calls: number;

  /** A store as two instances see it, which fails while `down` is set. */
  const connect = () => {
    const call = <T>(action: () => Promise<T>) => {
      calls++;
      return down ? Promise.reject(new Error('Redis is gone')) : action();
    };
    return new FallbackRateLimitStore({
      hit: (...args) => call(() => shared.hit(...args)),
      release: (...args) => call(() => shared.release(...args)),
      clear: (...args) => call(() => shared.clear(...args)),
      close: () => undefined,
    });
  };
  const isBlocked = async (store: FallbackRateLimitStore) =>
    (await store.hit(LIMIT, 'a')).retryAfterMs > 0;

  beforeEach(() => {
    now = 0;
    down = false;
    calls = 0;
    shared = new MemoryRateLimitStore();
    jest.spyOn(performance, 'now').mockImplementation(() => now);
    error = jest.spyOn(Logger.prototype, 'error').mockImplementation();
    log = jest.spyOn(Logger.prototype, 'log').mockImplementation();
  });
  afterEach(() => jest.restoreAllMocks());

  it('counts for all instances together', async () => {
    const [one, other] = [connect(), connect()];

    expect(await isBlocked(one)).toBe(false);
    expect(await isBlocked(other)).toBe(false);
    expect(await isBlocked(one)).toBe(true);
    expect(await isBlocked(other)).toBe(true);
  });

  it('keeps limiting on its own while the shared store fails', async () => {
    const store = connect();
    down = true;

    expect(await isBlocked(store)).toBe(false);
    expect(await isBlocked(store)).toBe(false);
    expect(await isBlocked(store)).toBe(true);
    // The others did not wait for a store that had just failed
    expect(calls).toBe(1);
    expect(error).toHaveBeenCalledTimes(1);
    expect(error).toHaveBeenCalledWith(
      expect.stringContaining('Redis is gone'),
    );
  });

  it('returns to the shared store once it answers again', async () => {
    const store = connect();
    down = true;
    await isBlocked(store);
    now = 5000;
    await isBlocked(store);
    expect(calls).toBe(2);
    expect(error).toHaveBeenCalledTimes(1);

    down = false;
    now = 10_000;
    expect(await isBlocked(store)).toBe(false);
    expect(shared.size(LIMIT)).toBe(1);
    // It could fail again at once
    expect(log).not.toHaveBeenCalled();

    now = 15_000;
    await isBlocked(store);
    await isBlocked(store);
    expect(log).toHaveBeenCalledTimes(1);
  });

  it('does not take an answer for a blocked key as a recovery', async () => {
    const store = connect();
    await isBlocked(store);
    await isBlocked(store);
    down = true;
    await store.hit(LIMIT, 'b');
    down = false;
    now = 20_000;

    expect(await isBlocked(store)).toBe(true);
    expect(log).not.toHaveBeenCalled();

    await store.hit(LIMIT, 'b');
    expect(log).toHaveBeenCalledTimes(1);
  });

  it('takes a hit back from the store that counted it', async () => {
    const store = connect();
    const inShared = await store.hit(LIMIT, 'a');
    down = true;
    now = 1;
    const inMemory = await store.hit(LIMIT, 'a');
    down = false;
    now = 6000;

    await store.release(LIMIT, 'a', inMemory.window);
    expect(shared.size(LIMIT)).toBe(1);
    await store.release(LIMIT, 'a', inShared.window);
    expect(shared.size(LIMIT)).toBe(0);
  });

  it('clears the counters of both stores', async () => {
    const store = connect();
    await shared.hit(LIMIT, 'a');
    down = true;
    await store.hit(LIMIT, 'a');
    await store.hit(LIMIT, 'a');
    down = false;
    now = 5000;
    await store.clear(LIMIT, 'a');
    expect(shared.size(LIMIT)).toBe(0);

    down = true;
    expect(await isBlocked(store)).toBe(false);
  });

  it('repeats the error every 5 minutes while the shared store fails', async () => {
    const store = connect();
    down = true;
    for (now = 0; now <= 600_000; now += 10_000) {
      await isBlocked(store);
    }

    expect(error).toHaveBeenCalledTimes(3);
  });

  it('does not report a recovery for a call that began before the failure', async () => {
    const store = connect();
    let answer: (hit: RateLimitHit) => void;
    jest
      .spyOn(shared, 'hit')
      .mockReturnValueOnce(new Promise((resolve) => (answer = resolve)));
    const slow = store.hit(LIMIT, 'a');
    down = true;
    await store.hit(LIMIT, 'b');
    answer({ retryAfterMs: 0, window: 'window' });
    await slow;

    expect(error).toHaveBeenCalledTimes(1);
    expect(log).not.toHaveBeenCalled();
  });

  it('does not fail a login when a counter cannot be updated', async () => {
    const store = connect();
    const { window } = await store.hit(LIMIT, 'a');
    down = true;

    await expect(store.release(LIMIT, 'a', window)).resolves.toBeUndefined();
    now = 5000;
    await expect(store.clear(LIMIT, 'a')).resolves.toBeUndefined();
  });
});

describe('createRateLimitStore', () => {
  afterEach(() => jest.restoreAllMocks());

  it('counts in memory without a Redis URL', async () => {
    expect(await createRateLimitStore({})).toBeInstanceOf(MemoryRateLimitStore);
  });

  it('starts and limits while Redis is unreachable, and logs that once', async () => {
    const error = jest.spyOn(Logger.prototype, 'error').mockImplementation();
    // Port 1 refuses connections
    const store = await createRateLimitStore({
      redisUrl: 'redis://:hunter2@127.0.0.1:1',
    });

    const waits = [];
    for (let i = 0; i < 3; i++) {
      waits.push((await store.hit(LIMIT, 'a')).retryAfterMs > 0);
    }
    (store as FallbackRateLimitStore).onApplicationShutdown();

    expect(waits).toEqual([false, false, true]);
    // One line for the connection, one for the limits
    expect(error).toHaveBeenCalledTimes(2);
    expect(JSON.stringify(error.mock.calls)).not.toContain('hunter2');
  });
});
