import { IsDefined, IsString, Matches } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';

// Far above the size of the user.username column, so no account is locked out.
// MaxLength would not do: it skips variation selectors, so it accepts any length.
export const LOGIN_USERNAME = /^[^]{0,1000}$/u;

export class LoginRequest {
  @ApiProperty({
    type: String,
    example: 'john99',
  })
  @IsString()
  @IsDefined()
  @Matches(LOGIN_USERNAME, { message: 'username is too long' })
  username: string;

  @ApiProperty({
    type: String,
    example: '********',
  })
  @IsString()
  @IsDefined()
  password: string;
}
