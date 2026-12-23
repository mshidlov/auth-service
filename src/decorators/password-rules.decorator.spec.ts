import { BadRequestException, ValidationPipe } from '@nestjs/common';
import { LoginRequest } from '../auth/entities/login.request';
import { SignupRequest } from '../auth/entities/signup.request';
import { ResetPasswordDto } from '../password/entities/reset-password.dto';
import { PASSWORD_MAX_LENGTH } from './password-max-length';

const TOO_COMMON = 'is too common, choose one that is harder to guess';

const TOO_LONG = `password must be shorter than or equal to ${PASSWORD_MAX_LENGTH} characters`;

const COMMON = [
  'Password1!',
  'P@ssw0rd',
  'Pa$$w0rd2026!',
  '123!Password',
  '$unshinE1!',
  'Welcome123!',
  'L3tme1n!!',
  '@Dmin12345',
  'Footba11!',
  'Trustno1!',
  'Summer2026!',
  'Qwerty123!',
  '1qaz@WSX',
  '!QAZ2wsx',
  '1Q2w3e4r!',
  'Abcd1234!',
  'Aa123456!',
  'Aaaaaa1!',
];

const ACCEPTED = [
  'Correct-Horse-7-Battery',
  'my Password is a Long 1!',
  'Password-manager-Rocks9!',
  'Dragonfly#Lamp42',
  'Test-Pilots4Hire!',
  'Mayflower!83xk',
  'x7#Kq9!vLm2$',
  'Password1!שלום',
  'Aa83#Bz6!41',
];

const validate = async (
  metatype: new () => object,
  body: object,
): Promise<string[]> => {
  try {
    await new ValidationPipe().transform(body, { type: 'body', metatype });
    return [];
  } catch (error) {
    if (!(error instanceof BadRequestException)) throw error;
    return (error.getResponse() as { message: string[] }).message;
  }
};

describe('common passwords', () => {
  const signup = (password: unknown) =>
    validate(SignupRequest, { username: 'matan', password });
  const reset = (newPassword: unknown) =>
    validate(ResetPasswordDto, { token: 'token', newPassword });

  it.each(COMMON)('rejects %s', async (password) => {
    expect(await signup(password)).toEqual([`password ${TOO_COMMON}`]);
    expect(await reset(password)).toEqual([`newPassword ${TOO_COMMON}`]);
  });

  it.each(ACCEPTED)('accepts %s', async (password) => {
    expect(await signup(password)).toEqual([]);
    expect(await reset(password)).toEqual([]);
  });

  it.each([undefined, null, 5, {}, ['Password1!']])(
    'leaves the non-string %p to the other rules',
    async (password) => {
      const messages = await signup(password);
      expect(messages).not.toEqual([]);
      expect(messages).not.toContain(`password ${TOO_COMMON}`);
    },
  );

  it.each([
    ['at the end', 'Coffee!12345678901', 'Coffee!839201746283'],
    ['at both ends', '123456Coffee!78901', '839201Coffee!746283'],
  ])('limits the padding %s', async (_name, common, accepted) => {
    expect(await signup(common)).toEqual([`password ${TOO_COMMON}`]);
    expect(await signup(accepted)).toEqual([]);
  });

  it('checks passwords up to the maximum length only', async () => {
    const password = (length: number) => 'A'.repeat(length - 2) + 'a1';
    const tooCommon = `password ${TOO_COMMON}`;
    expect(await signup(password(PASSWORD_MAX_LENGTH))).toContain(tooCommon);
    const messages = await signup(password(PASSWORD_MAX_LENGTH + 1));
    expect(messages.join()).toContain(TOO_LONG);
    expect(messages).not.toContain(tooCommon);
  });
});

describe('passwords containing the username', () => {
  const signup = (username: unknown, password: string) =>
    validate(SignupRequest, { username, password });
  const rejected = ['password must not contain the username'];

  it.each([
    ['matan', 'Matan#Lamp42'],
    ['Matan', 'Lamp42#mATAN'],
    ['matan', 'Lamp-matan-42'],
    ['a.b-_c', 'Lamp42#A.B-_C'],
  ])('rejects %s in %s', async (username, password) => {
    expect(await signup(username, password)).toEqual(rejected);
  });

  it.each([
    ['a different username', 'daniela', 'Daniel#Lamp42'],
    ['a very short username', 'dan', 'Dan#Lamp42!'],
    ['a dot that is not a wildcard', 'a.b-_c', 'Lamp42#AxB-_C'],
  ])('accepts %s', async (_name, username, password) => {
    expect(await signup(username, password)).toEqual([]);
  });

  it('compares passwords up to the maximum length only', async () => {
    const password = (length: number) => 'Matan#1'.padEnd(length, 'xyz');
    expect(await signup('matan', password(PASSWORD_MAX_LENGTH))).toEqual(
      rejected,
    );
    expect(await signup('matan', password(PASSWORD_MAX_LENGTH + 1))).toEqual([
      TOO_LONG,
    ]);
  });

  it('does not search when username and password are oversized', async () => {
    const half = 'a'.repeat(12_500);
    const username = `${half}b${half}`;
    const includes = jest.spyOn(String.prototype, 'includes');
    try {
      expect(await signup(username, 'a'.repeat(74_000))).toContain(TOO_LONG);
      expect(includes.mock.calls.some(([text]) => text === username)).toBe(
        false,
      );
    } finally {
      includes.mockRestore();
    }
  });

  it.each([undefined, null, 5, ''])(
    'reports only the username when it is %p',
    async (username) => {
      const messages = await signup(username, 'Lamp#Stone42');
      expect(messages).not.toEqual([]);
      expect(messages.join()).not.toContain('password');
    },
  );
});

it('does not apply either rule at login', async () => {
  const body = { username: 'password', password: 'Password1!' };
  expect(await validate(LoginRequest, body)).toEqual([]);
});
