import type { Request, Response } from 'express';
import {
  requestContext,
  requestLogPrefix,
  setRequestUser,
} from './request-context';

describe('requestContext', () => {
  const run = (ip: string | undefined, next: () => void) => {
    const setHeader = jest.fn<void, [string, string]>();
    requestContext(
      { ip, headers: { 'x-request-id': 'from-client' } } as unknown as Request,
      { setHeader } as unknown as Response,
      next,
    );
    return setHeader.mock.calls[0][1];
  };

  it('is empty outside of a request', () => {
    setRequestUser(1n);
    expect(requestLogPrefix()).toBe('');
  });

  it('generates a new id for every request', () => {
    const first = run('10.0.0.1', () => undefined);
    const second = run('10.0.0.1', () => undefined);

    expect(first).toMatch(/^[0-9a-f-]{36}$/);
    expect(second).not.toBe(first);
  });

  it.each([
    ['::ffff:10.0.0.1', '::ffff:10.0.0.1'],
    ['1.2.3.4 user=1\nforged', 'unknown'],
    [undefined, 'unknown'],
  ])('logs the address %p as %s', (ip, expected) => {
    let prefix = '';
    const id = run(ip, () => (prefix = requestLogPrefix()));

    expect(prefix).toBe(`request=${id} ip=${expected} user=- `);
  });

  it('keeps the users of concurrent requests apart', async () => {
    const prefixes = await Promise.all(
      [1, 2].map(
        (userId) =>
          new Promise<string>((resolve) => {
            run('10.0.0.1', () => {
              setRequestUser(userId);
              setImmediate(() => resolve(requestLogPrefix()));
            });
          }),
      ),
    );

    expect(prefixes[0]).toContain('user=1 ');
    expect(prefixes[1]).toContain('user=2 ');
  });
});
