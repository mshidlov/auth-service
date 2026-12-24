import { MemoryRateLimitStore, RateLimit } from './rate-limit.store';

const LIMIT: RateLimit = { name: 'test', max: 2, windowMs: 1000 };

describe('MemoryRateLimitStore', () => {
  let now: number;
  let store: MemoryRateLimitStore;

  beforeEach(() => {
    now = 0;
    jest.spyOn(performance, 'now').mockImplementation(() => now);
    store = new MemoryRateLimitStore(3);
  });
  afterEach(() => jest.restoreAllMocks());

  const wait = async (key: string) =>
    (await store.hit(LIMIT, key)).retryAfterMs;
  const block = async (key: string) => {
    await store.hit(LIMIT, key);
    await store.hit(LIMIT, key);
  };

  it('blocks until the window of the first hit ends, however often it is tried', async () => {
    expect(await wait('a')).toBe(0);
    now = 400;
    expect(await wait('a')).toBe(0);
    expect(await wait('a')).toBe(600);
    now = 999;
    expect(await wait('a')).toBe(1);
    now = 1000;
    expect(await wait('a')).toBe(0);
  });

  it('keeps limits and keys apart', async () => {
    await block('a');

    expect(await wait('b')).toBe(0);
    expect(await store.hit({ ...LIMIT, name: 'other' }, 'a')).toMatchObject({
      retryAfterMs: 0,
    });
  });

  it('takes back a hit only in the window it was counted in', async () => {
    const { window } = await store.hit(LIMIT, 'a');
    await store.hit(LIMIT, 'a');
    await store.release(LIMIT, 'a', window);
    expect(await wait('a')).toBe(0);
    expect(await wait('a')).toBeGreaterThan(0);

    now = 1000;
    await block('a');
    await store.release(LIMIT, 'a', window);
    expect(await wait('a')).toBeGreaterThan(0);
  });

  it('forgets a key without hits', async () => {
    const { window } = await store.hit(LIMIT, 'a');
    await store.release(LIMIT, 'a', window);
    await block('b');
    await store.clear(LIMIT, 'b');

    expect(store.size(LIMIT)).toBe(0);
  });

  describe('when full', () => {
    it('stays within its size, and keeps blocked keys blocked', async () => {
      await block('blocked');
      for (let i = 0; i < 100; i++) {
        expect(await wait(`flood ${i}`)).toBe(0);
        expect(store.size(LIMIT)).toBeLessThanOrEqual(3);
      }

      expect(await wait('blocked')).toBe(1000);
    });

    it('drops expired keys first', async () => {
      await block('expired');
      now = 500;
      await store.hit(LIMIT, 'a');
      await store.hit(LIMIT, 'b');
      now = 1000;
      await store.hit(LIMIT, 'c');

      // Both still have the hit from before
      for (const key of ['a', 'b']) {
        expect(await wait(key)).toBe(0);
        expect(await wait(key)).toBe(500);
      }
    });

    it('refuses new keys while every kept one is blocked', async () => {
      await block('a');
      now = 100;
      await block('b');
      await block('c');

      expect(await wait('d')).toBe(900);
      expect(store.size(LIMIT)).toBe(3);
      now = 1000;
      expect(await wait('d')).toBe(0);
    });
  });
});
