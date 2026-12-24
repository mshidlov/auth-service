import {
  Body,
  Controller,
  HttpCode,
  HttpStatus,
  Logger,
  Post,
  Put,
  UseGuards,
} from '@nestjs/common';
import { PasswordService } from './password.service';
import { ApiResponse } from '@nestjs/swagger';
import {
  ForgotPasswordDto,
  ResetPasswordDto,
  UpdatePasswordDto,
} from './entities';
import { IntParam } from '../decorators';
import { JwtGuard } from '../auth/guards';
import { JwtPayload, Public, RequirePermissions } from '../auth/decorators';
import { JwtPayloadDto, PrivilegeEnum } from '../auth/entities';
import { describeError } from '../logging/describe-error';

@UseGuards(JwtGuard)
@Controller('user')
export class PasswordController {
  private readonly logger = new Logger(PasswordController.name);

  constructor(private readonly passwordService: PasswordService) {}

  // Public: whoever forgot their password cannot sign in.
  @Public()
  @ApiResponse({
    status: HttpStatus.OK,
    description: `Answers 200 whether or not the address is known, to prevent email scraping.
A verified address of an active user gets an email with a link to reset the password.
The token in the link works once, for one hour.`,
  })
  @Post('password/forgot')
  @HttpCode(HttpStatus.OK)
  async forgotPassword(
    @Body() forgotPasswordDto: ForgotPasswordDto,
  ): Promise<void> {
    try {
      this.logger.log('Password reset link requested');
      await this.passwordService.forgotPassword(forgotPasswordDto.email);
      this.logger.log('Password reset request accepted');
    } catch (error) {
      this.logger.error(
        'Failed to request a password reset link',
        describeError(error),
      );
      throw error;
    }
  }

  // Public: the token from the email is the proof.
  @Public()
  @Post('password/reset')
  @HttpCode(HttpStatus.OK)
  async resetPassword(
    @Body() resetPasswordDto: ResetPasswordDto,
  ): Promise<void> {
    try {
      this.logger.log('Password reset attempt');
      const { userId } = await this.passwordService.resetPassword(
        resetPasswordDto.token,
        resetPasswordDto.newPassword,
      );
      this.logger.log(`Password reset for user ${userId}`);
    } catch (error) {
      this.logger.error('Failed to reset password', describeError(error));
      throw error;
    }
  }

  @RequirePermissions({ resource: 'user', privilege: PrivilegeEnum.UPDATE })
  @Put(':userId/password')
  async updatePassword(
    @JwtPayload() jwtPayload: JwtPayloadDto,
    @IntParam('userId') userId: number,
    @Body() updatePasswordDto: UpdatePasswordDto,
  ): Promise<void> {
    try {
      this.logger.log(
        `User ${jwtPayload.id} is updating password for user ${userId}`,
      );
      await this.passwordService.updatePassword(
        jwtPayload,
        userId,
        updatePasswordDto,
      );
      this.logger.log(
        `Password updated for user ${userId} by user ${jwtPayload.id}`,
      );
    } catch (error) {
      this.logger.error(
        `Failed to update password for user ${userId} by user ${jwtPayload.id}`,
        describeError(error),
      );
      throw error;
    }
  }
}
