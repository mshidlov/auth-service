import { AddressInfo, createServer, Server, Socket } from 'node:net';
import { setTimeout as delay } from 'node:timers/promises';
import { Logger } from '@nestjs/common';
import { RateLimit } from './rate-limit.store';
import { RedisRateLimitStore } from './redis-rate-limit.store';

const LIMIT: RateLimit = { name: 'test', max: 2, windowMs: 60_000 };
const COUNTED = '*2\r\n:0\r\n$6\r\nwindow\r\n';
// Long enough that socketTimeout (3 intervals) cannot end a connection whose
// pings fail after 500 ms: as in production, only the failed ping can
const PING_INTERVAL_MS = 600;

// The scripts run against a real Redis in test/shared-rate-limit.e2e-spec.ts.
// This server only answers, so that a test can choose how a connection fails.
jest.setTimeout(15_000);

describe('RedisRateLimitStore connection', () => {
  let server: Server;
  let store: RedisRateLimitStore;
  let sockets: Socket[];
  let error: jest.SpyInstance;
  let log: jest.SpyInstance;
  /** The answer to a command on the nth connection; undefined for silence. */
  let answer: (command: string, connection: number) => string | undefined;
  let answerAfterMs: number;

  const reply = (command: string) => {
    switch (command) {
      case 'HELLO':
        return '%1\r\n$6\r\nserver\r\n$5\r\nredis\r\n';
      case 'EVAL':
        return COUNTED;
      default:
        return '+OK\r\n';
    }
  };

  beforeEach(async () => {
    sockets = [];
    answer = reply;
    answerAfterMs = 0;
    error = jest.spyOn(Logger.prototype, 'error').mockImplementation();
    log = jest.spyOn(Logger.prototype, 'log').mockImplementation();
    server = createServer((socket) => {
      const connection = sockets.push(socket);
      socket.on('error', () => undefined);
      socket.on('data', (data) => {
        // Every command is a list of texts: *<count>, then $<length> and the text
        for (const [, command] of data
          .toString()
          .matchAll(/\*\d+\r\n\$\d+\r\n(\w+)\r\n/g)) {
          const text = answer(command, connection);
          if (text !== undefined) {
            setTimeout(() => socket.write(text), answerAfterMs);
          }
        }
      });
    });
    await new Promise<void>((resolve) =>
      server.listen(0, '127.0.0.1', resolve),
    );
    const { port } = server.address() as AddressInfo;
    store = new RedisRateLimitStore(
      `redis://127.0.0.1:${port}`,
      PING_INTERVAL_MS,
    );
  });
  afterEach(async () => {
    store.close();
    sockets.forEach((socket) => socket.destroy());
    await new Promise((resolve) => server.close(resolve));
    jest.restoreAllMocks();
  });

  const hit = () => store.hit(LIMIT, 'a');
  const waitFor = async (condition: () => Promise<boolean>) => {
    const deadline = performance.now() + 10_000;
    while (!(await condition()) && performance.now() < deadline) {
      await delay(50);
    }
    expect(await condition()).toBe(true);
  };
  const works = () =>
    hit().then(
      () => true,
      () => false,
    );

  it('replaces a connection that is dead but was never closed', async () => {
    await store.connect();
    expect(await works()).toBe(true);

    answer = (command, connection) =>
      connection === 1 ? undefined : reply(command);
    await expect(hit()).rejects.toThrow('timed out');

    await waitFor(works);
    expect(sockets).toHaveLength(2);
    expect(error).toHaveBeenCalledTimes(1);
    await waitFor(async () => log.mock.calls.length > 0);
    expect(log).toHaveBeenCalledWith('Connected to Redis again');
  });

  it.each([
    ['7', "-READONLY You can't write against a read only replica.\r\n"],
    [
      '6',
      "-ERR Error running script (call to f_0a1b): @user_script:9: @user_script: 9: -READONLY You can't write against a read only replica.\r\n",
    ],
  ])(
    'leaves a connection that became read-only on Redis %s, once',
    async (_version, readOnly) => {
      answer = (command, connection) =>
        command === 'EVAL' && connection === 1 ? readOnly : reply(command);
      await store.connect();

      const hits = await Promise.allSettled([hit(), hit(), hit()]);
      expect(hits.map(({ status }) => status)).toEqual(
        Array(3).fill('rejected'),
      );

      await waitFor(works);
      expect(sockets).toHaveLength(2);
    },
  );

  it('does not call a server that is too slow connected', async () => {
    answerAfterMs = 700;
    await store.connect();

    // Each connection gets ready, and is given up when a ping takes too long
    await waitFor(async () => sockets.length >= 3);
    expect(error).toHaveBeenCalledTimes(1);
    expect(log).not.toHaveBeenCalled();
  });

  it('repeats the error every 5 minutes', async () => {
    let skipped = 0;
    const start = performance.now();
    const startDate = Date.now();
    jest
      .spyOn(performance, 'now')
      .mockImplementation(() => start + Date.now() - startDate + skipped);
    await store.connect();
    answer = () => undefined;
    server.close();
    sockets.forEach((socket) => socket.destroy());
    await waitFor(async () => error.mock.calls.length > 0);
    await delay(500);
    expect(error).toHaveBeenCalledTimes(1);

    skipped = 300_000;
    await delay(3000);
    expect(error).toHaveBeenCalledTimes(2);
  });

  it('tries again when the server accepts a connection and stays silent', async () => {
    answer = (command, connection) =>
      connection === 1 ? undefined : reply(command);
    await store.connect();

    await waitFor(works);
  });

  it('keeps a connection that answers', async () => {
    await store.connect();
    await delay(4 * PING_INTERVAL_MS);

    expect(await works()).toBe(true);
    expect(sockets).toHaveLength(1);
    expect(error).not.toHaveBeenCalled();
  });

  it('does not connect again after it was closed', async () => {
    await store.connect();
    answer = () => undefined;
    const pending = hit();
    store.close();

    await expect(pending).rejects.toThrow();
    await delay(3 * PING_INTERVAL_MS);
    expect(sockets).toHaveLength(1);
  });
});
