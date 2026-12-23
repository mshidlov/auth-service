import {
  IsEmail,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsStrongPassword,
  Matches,
  MaxLength,
} from 'class-validator';
import { DoesNotContainProperty, IsNotCommonPassword } from '../../decorators';

// Length of the user.username column (Prisma's default VARCHAR for MySQL)
export const USERNAME_MAX_LENGTH = 191;

export const PASSWORD_MAX_LENGTH = 128;

// Google accounts use their email address as username, so names chosen at signup
// must not look like one. The small and fullwidth forms are listed because
// MySQL's utf8mb4_unicode_ci collation treats them as equal to "@".
const NO_AT_SIGN = /^[^@\uFE6B\uFF20]*$/;

export class SignupRequest {
  @IsString()
  @IsNotEmpty()
  @MaxLength(USERNAME_MAX_LENGTH)
  @Matches(NO_AT_SIGN, { message: 'username must not contain "@"' })
  username: string;

  @IsEmail()
  @IsOptional()
  @IsNotEmpty()
  email?: string;

  @MaxLength(PASSWORD_MAX_LENGTH)
  @IsStrongPassword(
    {
      minLength: 8,
      minLowercase: 1,
      minUppercase: 1,
      minNumbers: 1,
      minSymbols: 1,
    },
    {
      message:
        'password must be longer than or equal to 8 characters, contain at least 1 uppercase letter, 1 special character, and 1 number',
    },
  )
  @IsNotCommonPassword()
  @DoesNotContainProperty('username')
  password: string;
}
