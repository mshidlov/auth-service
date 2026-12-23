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

  it.each(['matan', 'first.last-1_2', 'שלום', 'a'.repeat(USERNAME_MAX_LENGTH)])(
    'accepts %s',
    async (username) => {
      await expect(validate(SignupRequest, username)).resolves.toMatchObject({
        username,
      });
    },
  );

  it.each([
    ['an email address', 'victim@gmail.com'],
    ['a fullwidth @', 'victim\uFF20gmail.com'],
    ['a small @', 'victim\uFE6Bgmail.com'],
    ['an @ after a line break', 'victim\n@gmail.com'],
  ])('rejects %s', async (_name, username) => {
    expect(await messages(username)).toEqual(['username must not contain "@"']);
  });

  it('rejects a name longer than the database column', async () => {
    expect(await messages('a'.repeat(USERNAME_MAX_LENGTH + 1))).toEqual([
      'username must be shorter than or equal to 191 characters',
    ]);
  });

  it.each([undefined, '', 5])('still rejects %p', async (username) => {
    await messages(username);
  });

  it('does not lock out existing accounts that log in with an email', async () => {
    await expect(
      validate(LoginRequest, 'victim@gmail.com'),
    ).resolves.toBeDefined();
  });
});
