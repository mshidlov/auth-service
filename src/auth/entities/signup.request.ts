import {
  IsEmail,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsStrongPassword,
  Matches,
  MaxLength,
} from 'class-validator';
import {
  DoesNotContainProperty,
  IsNotCommonPassword,
  PASSWORD_MAX_LENGTH,
} from '../../decorators';

// Length of the user.username column (Prisma's default VARCHAR for MySQL)
export const USERNAME_MAX_LENGTH = 191;

// ASCII only, so that a name cannot imitate another one with lookalike letters,
// invisible characters or surrounding spaces. "@" must stay excluded: Google
// accounts use their email address as username, so names chosen at signup must
// not look like one.
const USERNAME_PATTERN = /^(?![._-])[A-Za-z0-9._-]+(?<![._-])$/;

export class SignupRequest {
  @IsString()
  @IsNotEmpty()
  @MaxLength(USERNAME_MAX_LENGTH)
  @Matches(USERNAME_PATTERN, {
    message:
      'username may contain only the letters A-Z and a-z, digits, ".", "_" and "-", and must start and end with a letter or digit',
  })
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
