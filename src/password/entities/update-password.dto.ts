import { ApiProperty, PickType } from '@nestjs/swagger';
import { IsNotEmpty, IsString } from 'class-validator';
import { ResetPasswordDto } from './reset-password.dto';

export class UpdatePasswordDto extends PickType(ResetPasswordDto, [
  'newPassword',
] as const) {
  // Like at login, no other rules: they may be newer than the password
  @ApiProperty({
    type: String,
    example: 'Curr3nt-passphrase!',
  })
  @IsString()
  @IsNotEmpty()
  oldPassword: string;
}
