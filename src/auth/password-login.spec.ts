import { Logger, UnauthorizedException } from '@nestjs/common';
import { AuthUtils, SavedPassword } from './auth.util';
import { createAuthOptions, PBKDF2_ITERATIONS } from './auth-options.factory';
import { AuthenticationRepository } from './authentication.repository';
import { AuthenticationService } from './authentication.service';
import { TokenService } from './token.service';

const PASSWORD = 'Correct-Horse-1!';

describe('password login', () => {
  const utils = new AuthUtils(createAuthOptions());
  const weakUtils = new AuthUtils({ ...createAuthOptions(), iterations: 1 });
  const replacePasswordHash = jest.fn();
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
        getOrCreateUserRefreshToken: async () => ({ token: 'refresh' }),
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
    replacePasswordHash.mockReset().mockResolvedValue(undefined);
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

  it.each(['isBlocked', 'isDeleted'])(
    'rejects an account that %s without upgrading its hash',
    async (flag) => {
      const saved = await row(weakUtils);

      await expect(login(user(saved, { [flag]: true }))).rejects.toThrow(
        UnauthorizedException,
      );
      expect(replacePasswordHash).not.toHaveBeenCalled();
    },
  );
});

describe('AuthenticationRepository.replacePasswordHash', () => {
  it('only replaces the hash that was checked', async () => {
    const updateMany = jest.fn();
    const repository = new AuthenticationRepository({
      password: { updateMany },
    } as any);

    await repository.replacePasswordHash({ id: 5n, password: 'old' } as any, {
      hash: 'new',
      salt: 'salt',
      iterations: 9,
      pepperVersion: '2',
    });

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
