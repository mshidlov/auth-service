import { Logger, UnauthorizedException } from '@nestjs/common';
import { AuthUtils, SavedPassword } from './auth.util';
import { createAuthOptions, PBKDF2_ITERATIONS } from './auth-options.factory';
import { AuthenticationConf } from './authentication.conf';
import { AuthenticationModule } from './authentication.module';
import { AuthenticationRepository } from './authentication.repository';
import { AuthenticationService } from './authentication.service';
import { AuthOptions } from './entities/auth-options.dto';
import { TokenService } from './token.service';

const PASSWORD = 'Correct-Horse-1!';

// Real password hashing is slow on a busy machine
jest.setTimeout(30_000);

describe('password login', () => {
  const utils = new AuthUtils(createAuthOptions());
  const weakUtils = new AuthUtils({ ...createAuthOptions(), iterations: 1 });
  const replacePasswordHash = jest.fn();
  const startSession = jest.fn();
  let hashPassword: jest.SpyInstance;

  const row = async (hasher: AuthUtils) => {
    const { hash, ...rest } = await hasher.hashPassword(PASSWORD);
    return { id: 5n, userId: 1n, password: hash, ...rest };
  };
  const login = (user: object | null, password = PASSWORD) =>
    new AuthenticationService(
      utils,
      { sign: async () => 'jwt' } as unknown as TokenService,
      {
        getUserByUsername: async () => user,
        startSession,
        getUserRolesAndPermissions: async () => ({
          roles: [],
          permissions: [],
        }),
        replacePasswordHash,
      } as unknown as AuthenticationRepository,
    ).login({ username: 'user', password });
  const user = (password: SavedPassword | null, extra = {}) => ({
    id: 1n,
    accountId: 10n,
    password,
    ...extra,
  });

  beforeEach(() => {
    replacePasswordHash.mockReset().mockResolvedValue(true);
    startSession.mockReset().mockResolvedValue({ token: 'refresh' });
    hashPassword = jest.spyOn(utils, 'hashPassword');
  });
  afterEach(() => jest.restoreAllMocks());

  it('leaves an up-to-date hash alone', async () => {
    const saved = await row(utils);
    hashPassword.mockClear();

    await login(user(saved));

    expect(hashPassword).not.toHaveBeenCalled();
    expect(replacePasswordHash).not.toHaveBeenCalled();
  });

  it('answers 401 when the password is replaced during the login', async () => {
    startSession.mockResolvedValue(null);

    await expect(login(user(await row(utils)))).rejects.toMatchObject({
      status: 401,
    });
    expect(startSession).toHaveBeenCalledWith(1n, 5n);
  });

  it('upgrades a single-iteration hash', async () => {
    const saved = await row(weakUtils);

    await login(user(saved));

    expect(replacePasswordHash).toHaveBeenCalledTimes(1);
    const [current, { hash, ...rest }] = replacePasswordHash.mock.calls[0];
    expect(current).toBe(saved);
    expect(rest.iterations).toBe(PBKDF2_ITERATIONS);
    await expect(
      utils.isPasswordCorrect({ password: hash, ...rest }, PASSWORD),
    ).resolves.toBe(true);
  });

  it.each([
    [true, 1],
    [false, 0],
  ])('logs an upgrade only if a row was replaced (%s)', async (replaced, n) => {
    const log = jest.spyOn(Logger.prototype, 'log').mockImplementation();
    replacePasswordHash.mockResolvedValue(replaced);

    await login(user(await row(weakUtils)));

    const upgrades = log.mock.calls.filter(([message]) =>
      String(message).startsWith('Upgraded'),
    );
    expect(upgrades).toHaveLength(n);
  });

  it('still logs in when the upgrade fails', async () => {
    const error = jest.spyOn(Logger.prototype, 'error').mockImplementation();
    replacePasswordHash.mockRejectedValue(new Error('db down'));

    await expect(login(user(await row(weakUtils)))).resolves.toMatchObject({
      access_token: 'jwt',
    });
    expect(error).toHaveBeenCalledWith(expect.stringContaining('db down'));
  });

  it.each([
    ['an unknown username', async () => null],
    ['an account without a password', async () => user(null)],
    ['a wrong password on a weak hash', async () => user(await row(weakUtils))],
  ])('spends a full hash on %s', async (_name, getUser) => {
    await expect(login(await getUser(), 'wrong')).rejects.toThrow(
      UnauthorizedException,
    );

    expect(hashPassword).toHaveBeenCalledTimes(1);
    expect(replacePasswordHash).not.toHaveBeenCalled();
  });

  it('spends no second hash on a wrong password for a full-cost row', async () => {
    const saved = await row(utils);
    hashPassword.mockClear();
    // As after PASSWORD_PEPPER is turned on
    jest.spyOn(utils, 'needsRehash').mockReturnValue(true);

    await expect(login(user(saved), 'wrong')).rejects.toThrow(
      UnauthorizedException,
    );

    expect(hashPassword).not.toHaveBeenCalled();
  });

  it.each(['isBlocked', 'isDeleted'])(
    'spends a full hash on an account that %s, without upgrading its row',
    async (flag) => {
      const saved = await row(weakUtils);

      await expect(login(user(saved, { [flag]: true }))).rejects.toThrow(
        UnauthorizedException,
      );
      expect(hashPassword).toHaveBeenCalledTimes(1);
      expect(replacePasswordHash).not.toHaveBeenCalled();
    },
  );
});

describe('AuthenticationModule', () => {
  afterEach(() => jest.restoreAllMocks());

  it('passes PASSWORD_PEPPER on to the hashing options', () => {
    jest.spyOn(Logger.prototype, 'log').mockImplementation();
    const conf = new AuthenticationConf({
      get: (name: string) =>
        name === 'JWT_EXPIRES_IN' ? '15m' : `value of ${name}`.padEnd(32, '.'),
    } as any);
    const provider = Reflect.getMetadata(
      'providers',
      AuthenticationModule,
    ).find((it: { provide?: unknown }) => it.provide === AuthOptions);

    expect(provider.inject).toEqual([AuthenticationConf]);
    expect(provider.useFactory(conf).pepper).toContain(
      'value of PASSWORD_PEPPER',
    );
  });
});

describe('AuthenticationRepository.replacePasswordHash', () => {
  it('only replaces the hash that was checked', async () => {
    const updateMany = jest.fn().mockResolvedValue({ count: 0 });
    const repository = new AuthenticationRepository({
      password: { updateMany },
    } as any);

    await expect(
      repository.replacePasswordHash({ id: 5n, password: 'old' } as any, {
        hash: 'new',
        salt: 'salt',
        iterations: 9,
        pepperVersion: '2',
      }),
    ).resolves.toBe(false);

    expect(updateMany).toHaveBeenCalledWith({
      where: { id: 5n, password: 'old' },
      data: {
        password: 'new',
        salt: 'salt',
        iterations: 9,
        pepperVersion: '2',
      },
    });
  });
});
