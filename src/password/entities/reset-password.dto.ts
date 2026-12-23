import {
  IsNotEmpty,
  IsString,
  IsStrongPassword,
  MaxLength,
} from 'class-validator';
import { PASSWORD_MAX_LENGTH } from '../../auth/entities/signup.request';
import { IsNotCommonPassword } from '../../decorators';

export class ResetPasswordDto {
  @IsString()
  @IsNotEmpty()
  token: string;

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
  @IsNotEmpty()
  newPassword: string;
}
