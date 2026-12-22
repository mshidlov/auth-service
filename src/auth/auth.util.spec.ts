import { AuthUtils } from './auth.util';
import { AuthOptions } from './entities/auth-options.dto';

const PASSWORD = 'Correct-Horse-1!';

const options = (overrides: Partial<AuthOptions> = {}): AuthOptions => ({
  saltLength: 16,
  hashLength: 64,
  iterations: 10,
  digest: 'sha512',
  algorithm: 'pbkdf2',
  pepper: '',
  pepperVersion: '1',
  ...overrides,
});

describe('AuthUtils', () => {
  describe('pbkdf2', () => {
    const utils = new AuthUtils(options());

    it('verifies the password it hashed', async () => {
      const { hash, salt, iterations } = await utils.hashPassword(PASSWORD);

      expect(hash).toHaveLength(128);
      expect(iterations).toBe(10);
      await expect(
        utils.isPasswordCorrect(hash, salt, iterations, PASSWORD),
      ).resolves.toBe(true);
    });

    it('rejects a wrong password', async () => {
      const { hash, salt, iterations } = await utils.hashPassword(PASSWORD);

      await expect(
        utils.isPasswordCorrect(hash, salt, iterations, PASSWORD + 'x'),
      ).resolves.toBe(false);
    });

    it('uses a fresh salt for every hash', async () => {
      const first = await utils.hashPassword(PASSWORD);
      const second = await utils.hashPassword(PASSWORD);

      expect(first.salt).not.toBe(second.salt);
      expect(first.hash).not.toBe(second.hash);
    });

    it('mixes the pepper into the hash', async () => {
      const peppered = new AuthUtils(options({ pepper: 'pepper-a' }));
      const otherPepper = new AuthUtils(options({ pepper: 'pepper-b' }));
      const { hash, salt, iterations } = await peppered.hashPassword(PASSWORD);

      await expect(
        peppered.isPasswordCorrect(hash, salt, iterations, PASSWORD),
      ).resolves.toBe(true);
      await expect(
        otherPepper.isPasswordCorrect(hash, salt, iterations, PASSWORD),
      ).resolves.toBe(false);
    });
  });

  describe('bcrypt', () => {
    // saltLength is passed to bcrypt as the number of rounds
    const utils = new AuthUtils(
      options({ algorithm: 'bcrypt', saltLength: 4 }),
    );

    it('verifies the password it hashed and rejects a wrong one', async () => {
      const { hash, salt, iterations } = await utils.hashPassword(PASSWORD);

      expect(hash.startsWith('$2')).toBe(true);
      await expect(
        utils.isPasswordCorrect(hash, salt, iterations, PASSWORD),
      ).resolves.toBe(true);
      await expect(
        utils.isPasswordCorrect(hash, salt, iterations, PASSWORD + 'x'),
      ).resolves.toBe(false);
    });
  });

  describe('argon2', () => {
    const utils = new AuthUtils(options({ algorithm: 'argon2' }));

    it('verifies the password it hashed and rejects a wrong one', async () => {
      const { hash, salt, iterations } = await utils.hashPassword(PASSWORD);

      expect(hash.startsWith('$argon2id$')).toBe(true);
      await expect(
        utils.isPasswordCorrect(hash, salt, iterations, PASSWORD),
      ).resolves.toBe(true);
      await expect(
        utils.isPasswordCorrect(hash, salt, iterations, PASSWORD + 'x'),
      ).resolves.toBe(false);
    });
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
