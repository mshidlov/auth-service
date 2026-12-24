import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Logger,
  Param,
  Post,
  Res,
  UseGuards,
} from '@nestjs/common';
import { IntParam } from '../decorators';
import type { Response } from 'express';
import { CreateEmailAddressDto, EmailAddressDto } from './entities';
import { EmailService } from './email.service';
import { JwtPayloadDto, PrivilegeEnum } from '../auth/entities';
import { JwtPayload, Public, RequirePermissions } from '../auth/decorators';
import { JwtGuard } from '../auth/guards';
import { describeError } from '../logging/describe-error';
import {
  CONFIRM_VERIFICATION_PAGE,
  EMAIL_VERIFIED_PAGE,
  VERIFICATION_PAGE_HEADERS,
} from './verification-page';

@UseGuards(JwtGuard)
@Controller('user')
export class EmailController {
  private readonly logger = new Logger(EmailController.name);

  constructor(private readonly emailService: EmailService) {}

  @Post(':userId/email')
  @RequirePermissions({ resource: 'user', privilege: PrivilegeEnum.UPDATE })
  async createEmail(
    @JwtPayload() jwtPayload: JwtPayloadDto,
    @IntParam('userId') userId: number,
    @Body() createEmailAddressDto: CreateEmailAddressDto,
  ): Promise<EmailAddressDto> {
    try {
      this.logger.log(
        `User ${jwtPayload.id} is creating email for user ${userId}`,
      );
      const response = await this.emailService.createEmail(
        jwtPayload,
        userId,
        createEmailAddressDto,
      );
      this.logger.log(
        `Email created for user ${userId} by user ${jwtPayload.id}`,
      );
      return response;
    } catch (error) {
      this.logger.error(
        `Failed to create email for user ${userId} by user ${jwtPayload.id}`,
        describeError(error),
      );
      throw error;
    }
  }

  @Get(':userId/email/:emailId')
  @RequirePermissions({ resource: 'user', privilege: PrivilegeEnum.READ })
  async getEmail(
    @JwtPayload() jwtPayload: JwtPayloadDto,
    @IntParam('userId') userId: number,
    @IntParam('emailId') emailId: number,
  ): Promise<EmailAddressDto> {
    try {
      this.logger.log(
        `User ${jwtPayload.id} is getting email ${emailId} for user ${userId}`,
      );
      const response = await this.emailService.getEmail(
        userId,
        jwtPayload.account,
        emailId,
      );
      this.logger.log(
        `Email ${emailId} fetched for user ${userId} by user ${jwtPayload.id}`,
      );
      return response;
    } catch (error) {
      this.logger.error(
        `Failed to get email ${emailId} for user ${userId} by user ${jwtPayload.id}`,
        describeError(error),
      );
      throw error;
    }
  }

  @RequirePermissions({ resource: 'user', privilege: PrivilegeEnum.READ })
  @Get(':userId/email')
  async getEmails(
    @JwtPayload() jwtPayload: JwtPayloadDto,
    @IntParam('userId') userId: number,
  ): Promise<EmailAddressDto[]> {
    try {
      this.logger.log(
        `User ${jwtPayload.id} is getting emails for user ${userId}`,
      );
      const response = await this.emailService.getEmails(
        userId,
        jwtPayload.account,
      );
      this.logger.log(
        `Emails fetched for user ${userId} by user ${jwtPayload.id}`,
      );
      return response;
    } catch (error) {
      this.logger.error(
        `Failed to get emails for user ${userId} by user ${jwtPayload.id}`,
        describeError(error),
      );
      throw error;
    }
  }

  @RequirePermissions({ resource: 'user', privilege: PrivilegeEnum.DELETE })
  @Delete(':userId/email/:emailId')
  async deleteEmail(
    @JwtPayload() jwtPayload: JwtPayloadDto,
    @IntParam('userId') userId: number,
    @IntParam('emailId') emailId: number,
  ): Promise<void> {
    try {
      this.logger.log(
        `User ${jwtPayload.id} is deleting email ${emailId} for user ${userId}`,
      );
      await this.emailService.deleteEmail(userId, jwtPayload.account, emailId);
      this.logger.log(
        `Email ${emailId} deleted for user ${userId} by user ${jwtPayload.id}`,
      );
    } catch (error) {
      this.logger.error(
        `Failed to delete email ${emailId} for user ${userId} by user ${jwtPayload.id}`,
        describeError(error),
      );
      throw error;
    }
  }

  // Public: the link is opened from an email, and the token in it is the proof.
  // It only shows a page: the button on it sends the POST below.
  @Public()
  @Get(':userId/email/:emailId/verify/:token')
  async confirmVerification(
    @IntParam('userId') userId: number,
    @IntParam('emailId') emailId: number,
    @Param('token') token: string,
    @Res({ passthrough: true }) response: Response,
  ): Promise<string> {
    try {
      this.logger.log(
        `Opening the verification page of email ${emailId} for user ${userId}`,
      );
      response.set(VERIFICATION_PAGE_HEADERS);
      await this.emailService.checkVerificationToken(userId, emailId, token);
      this.logger.log(
        `Verification page of email ${emailId} opened for user ${userId}`,
      );
      return CONFIRM_VERIFICATION_PAGE;
    } catch (error) {
      this.logger.error(
        `Failed to open the verification page of email ${emailId} for user ${userId}`,
        describeError(error),
      );
      throw error;
    }
  }

  // Public: the token from the email is the proof.
  @Public()
  @Post(':userId/email/:emailId/verify/:token')
  @HttpCode(HttpStatus.OK)
  async verifyEmail(
    @IntParam('userId') userId: number,
    @IntParam('emailId') emailId: number,
    @Param('token') token: string,
    @Res({ passthrough: true }) response: Response,
  ): Promise<string> {
    try {
      this.logger.log(`Verifying email ${emailId} for user ${userId}`);
      response.set(VERIFICATION_PAGE_HEADERS);
      await this.emailService.verifyEmail(userId, emailId, token);
      this.logger.log(`Email ${emailId} verified for user ${userId}`);
      return EMAIL_VERIFIED_PAGE;
    } catch (error) {
      this.logger.error(
        `Failed to verify email ${emailId} for user ${userId}`,
        describeError(error),
      );
      throw error;
    }
  }
}
