import { ApiProperty } from '@nestjs/swagger';
import {
  IsNotEmpty,
  IsString,
  IsStrongPassword,
  MaxLength,
} from 'class-validator';
import { IsNotCommonPassword, PASSWORD_MAX_LENGTH } from '../../decorators';

export class ResetPasswordDto {
  @ApiProperty({
    type: String,
    example: 'eyJhbGciOiJIUzI1NiJ9.e30.signature',
  })
  @IsString()
  @IsNotEmpty()
  token: string;

  @ApiProperty({
    type: String,
    example: 'N3w-passphrase!',
  })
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
