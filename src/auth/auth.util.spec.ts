import { Logger } from '@nestjs/common';
import { pbkdf2Sync } from 'crypto';
import { AuthUtils, SavedPassword } from './auth.util';
import { createAuthOptions } from './auth-options.factory';
import { AuthOptions } from './entities/auth-options.dto';

const PASSWORD = 'Correct-Horse-1!';

// Real password hashing is slow on a busy machine
jest.setTimeout(30_000);

const options = (overrides: Partial<AuthOptions> = {}): AuthOptions => ({
  saltLength: 16,
  hashLength: 64,
  iterations: 10,
  bcryptCost: 4,
  digest: 'sha512',
  algorithm: 'pbkdf2',
  pepper: '',
  ...overrides,
});

const save = async (utils: AuthUtils): Promise<SavedPassword> => {
  const { hash, ...rest } = await utils.hashPassword(PASSWORD);
  return { password: hash, ...rest };
};

describe('AuthUtils', () => {
  afterEach(() => jest.restoreAllMocks());

  it('is configured with at least the OWASP minimum of iterations', () => {
    expect(createAuthOptions()).toMatchObject({
      algorithm: 'pbkdf2',
      digest: 'sha512',
      pepper: '',
    });
    expect(createAuthOptions().iterations).toBeGreaterThanOrEqual(210_000);
    expect(createAuthOptions('secret').pepper).toBe('secret');
  });

  describe.each(['pbkdf2', 'bcrypt', 'argon2'] as const)('%s', (algorithm) => {
    const utils = new AuthUtils(options({ algorithm }));
    const peppered = new AuthUtils(options({ algorithm, pepper: 'a' }));
    const otherPepper = new AuthUtils(options({ algorithm, pepper: 'b' }));

    it('verifies the password it hashed and rejects a wrong one', async () => {
      const saved = await save(utils);

      await expect(utils.isPasswordCorrect(saved, PASSWORD)).resolves.toBe(
        true,
      );
      await expect(
        utils.isPasswordCorrect(saved, PASSWORD + 'x'),
      ).resolves.toBe(false);
      expect(utils.needsRehash(saved)).toBe(false);
    });

    it('mixes the pepper into the hash', async () => {
      const saved = await save(peppered);

      expect(saved.pepperVersion).toBe('2');
      await expect(peppered.isPasswordCorrect(saved, PASSWORD)).resolves.toBe(
        true,
      );
      await expect(
        otherPepper.isPasswordCorrect(saved, PASSWORD),
      ).resolves.toBe(false);
    });

    it('accepts a hash from before the pepper was set, but wants it replaced', async () => {
      const saved = await save(utils);

      expect(saved.pepperVersion).toBe('1');
      await expect(peppered.isPasswordCorrect(saved, PASSWORD)).resolves.toBe(
        true,
      );
      expect(peppered.needsRehash(saved)).toBe(true);
    });
  });

  it('verifies rows written by earlier versions', async () => {
    const saved = {
      password: pbkdf2Sync(PASSWORD, 'salt', 1, 64, 'sha512').toString('hex'),
      salt: 'salt',
      iterations: 1,
      pepperVersion: '1',
    };
    const utils = new AuthUtils(options());

    await expect(utils.isPasswordCorrect(saved, PASSWORD)).resolves.toBe(true);
    expect(utils.needsRehash(saved)).toBe(true);
  });

  it('uses a fresh salt for every hash', async () => {
    const utils = new AuthUtils(options());
    const first = await save(utils);
    const second = await save(utils);

    expect(first.salt).not.toBe(second.salt);
    expect(first.password).not.toBe(second.password);
  });

  it('rejects a stored hash of another length', async () => {
    const utils = new AuthUtils(options());
    const saved = await save(utils);

    await expect(
      utils.isPasswordCorrect({ ...saved, password: 'abcd' }, PASSWORD),
    ).resolves.toBe(false);
  });

  it('rejects and reports a hash whose pepper is no longer configured', async () => {
    const error = jest.spyOn(Logger.prototype, 'error').mockImplementation();
    const saved = await save(new AuthUtils(options({ pepper: 'a' })));

    await expect(
      new AuthUtils(options()).isPasswordCorrect(saved, PASSWORD),
    ).resolves.toBe(false);
    expect(error).toHaveBeenCalledWith(
      expect.stringContaining('pepper version 2'),
    );
  });

  it('tells rows that are answered faster than a current one', async () => {
    const saved = await save(new AuthUtils(options()));
    const peppered = new AuthUtils(options({ pepper: 'a' }));

    expect(peppered.isCheapToCheck(saved)).toBe(false);
    expect(peppered.isCheapToCheck({ ...saved, iterations: 9 })).toBe(true);
    expect(
      new AuthUtils(options()).isCheapToCheck({ ...saved, pepperVersion: '2' }),
    ).toBe(true);
  });

  it('wants a bcrypt hash of a lower cost replaced', async () => {
    const saved = await save(new AuthUtils(options({ algorithm: 'bcrypt' })));

    expect(
      new AuthUtils(
        options({ algorithm: 'bcrypt', bcryptCost: 5 }),
      ).needsRehash(saved),
    ).toBe(true);
  });

  it('throws for an unsupported algorithm', async () => {
    const utils = new AuthUtils(
      options({ algorithm: 'md5' as unknown as AuthOptions['algorithm'] }),
    );

    await expect(utils.hashPassword(PASSWORD)).rejects.toThrow(
      'Unsupported algorithm: md5',
    );
  });
});
