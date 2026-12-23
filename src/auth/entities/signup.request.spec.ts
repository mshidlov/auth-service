import { BadRequestException, ValidationPipe } from '@nestjs/common';
import { LoginRequest } from './login.request';
import { PASSWORD_MAX_LENGTH } from '../../decorators';
import { SignupRequest, USERNAME_MAX_LENGTH } from './signup.request';

describe('SignupRequest password', () => {
  const validate = (metatype: new () => object, length: number) =>
    new ValidationPipe().transform(
      { username: 'user', password: 'Passw0rd!'.padEnd(length, 'x') },
      { type: 'body', metatype },
    );

  it('is limited in length', async () => {
    await expect(
      validate(SignupRequest, PASSWORD_MAX_LENGTH),
    ).resolves.toBeDefined();
    await expect(
      validate(SignupRequest, PASSWORD_MAX_LENGTH + 1),
    ).rejects.toThrow(BadRequestException);
  });

  it('is not limited at login, where older accounts may exceed it', async () => {
    await expect(
      validate(LoginRequest, PASSWORD_MAX_LENGTH + 1),
    ).resolves.toBeDefined();
  });
});

describe('SignupRequest username', () => {
  const password = 'Lamp#Stone42';
  const USERNAME_MESSAGE =
    'username may contain only the letters A-Z and a-z, digits, ".", "_" and "-", and must start and end with a letter or digit';
  const validate = (metatype: new () => object, username: unknown) =>
    new ValidationPipe().transform(
      { username, password },
      { type: 'body', metatype },
    );
  const messages = async (username: unknown): Promise<string[]> => {
    const error = await validate(SignupRequest, username).catch((e) => e);
    expect(error).toBeInstanceOf(BadRequestException);
    return error.getResponse().message;
  };

  it.each([
    'matan',
    'first.last-1_2',
    'John99',
    'a',
    '7',
    'a..b',
    'a'.repeat(USERNAME_MAX_LENGTH),
  ])('accepts %s', async (username) => {
    await expect(validate(SignupRequest, username)).resolves.toMatchObject({
      username,
    });
  });

  it.each([
    ['an email address', 'victim@gmail.com'],
    ['a fullwidth @', 'victim\uFF20gmail.com'],
    ['a small @', 'victim\uFE6Bgmail.com'],
    ['an @ after a line break', 'victim\n@gmail.com'],
    ['a Cyrillic lookalike letter', 'm\u0430tan'],
    ['a fullwidth letter', '\uFF4Datan'],
    ['an accented letter', 'mat\u00E1n'],
    ['a non-Latin name', 'שלום'],
    ['a non-ASCII digit', 'matan\u0661'],
    ['a zero-width space', 'ma\u200Btan'],
    ['a leading space', ' matan'],
    ['a trailing space', 'matan '],
    ['an inner space', 'ma tan'],
    ['a trailing line break', 'matan\n'],
    ['a leading separator', '.matan'],
    ['a trailing separator', 'matan-'],
    ['only a separator', '_'],
  ])('rejects %s', async (_name, username) => {
    expect(await messages(username)).toEqual([USERNAME_MESSAGE]);
  });

  it('rejects a name longer than the database column', async () => {
    expect(await messages('a'.repeat(USERNAME_MAX_LENGTH + 1))).toEqual([
      'username must be shorter than or equal to 191 characters',
    ]);
  });

  it('rejects a very long name without slowing down', async () => {
    expect(await messages(`a${'.'.repeat(1_000_000)}`)).toContain(
      USERNAME_MESSAGE,
    );
  });

  it.each([undefined, '', 5])('still rejects %p', async (username) => {
    await messages(username);
  });

  it.each([
    'victim@gmail.com',
    'שלום',
    ' matan ',
    '.matan-',
    'a'.repeat(USERNAME_MAX_LENGTH + 1),
  ])('does not lock out an existing account named %p', async (username) => {
    await expect(validate(LoginRequest, username)).resolves.toMatchObject({
      username,
    });
  });
});
