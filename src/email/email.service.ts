import {
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { CreateEmailAddressDto, EmailAddressDto } from './entities';
import { EmailRepository } from './email.repository';
import { EmailConfig } from './email.config';
import { JwtPayloadDto } from '../auth/entities';
import { Jwt, JwtPayload, TokenService } from '../auth/token.service';
import { TokenPurpose } from '../auth/token-purpose';
import type { user, user_email } from '../generated/prisma/client';
import { LimitationExceedException, UniqueException } from './exceptions';
import { describeError } from '../logging/describe-error';
import { setRequestUser } from '../logging/request-context';
import { MailingService } from '../notifications/mailing.service';

const VERIFICATION_TOKEN_TTL = '24h';

@Injectable()
export class EmailService {
  private readonly logger = new Logger(EmailService.name);

  constructor(
    private readonly emailConfig: EmailConfig,
    private readonly tokenService: TokenService,
    private readonly mailingService: MailingService,
    private readonly emailRepository: EmailRepository,
  ) {}

  /**
   * Users can only add an address to themselves: a verified address can reset
   * the password, so adding one to somebody else would hand over their user.
   */
  async createEmail(
    caller: JwtPayloadDto,
    userId: number,
    createEmailAddressDto: CreateEmailAddressDto,
  ): Promise<EmailAddressDto> {
    if (caller.id !== userId) {
      throw new ForbiddenException('Cannot add an email to another user');
    }
    const email = await this.saveEmail(caller, createEmailAddressDto.email);
    if (!email) {
      throw new NotFoundException(`User with id ${userId} not found`);
    }
    try {
      await this.sendVerificationEmail(email);
    } catch (error) {
      this.logger.error(
        `Failed to send the verification email for email ${email.id} of user ${userId}`,
        describeError(error),
      );
    }
    return this.toDto(email);
  }

  async getEmail(
    userId: number,
    accountId: number,
    emailId: number,
  ): Promise<EmailAddressDto> {
    const email = await this.emailRepository.getEmail(
      userId,
      accountId,
      emailId,
    );
    if (!email) {
      throw this.emailNotFound(userId, emailId);
    }
    return this.toDto(email);
  }

  async getEmails(
    userId: number,
    accountId: number,
  ): Promise<EmailAddressDto[]> {
    const emails = await this.emailRepository.getEmails(userId, accountId);
    if (!emails) {
      throw new NotFoundException(`User with id ${userId} not found`);
    }
    return emails.map((email) => this.toDto(email));
  }

  async deleteEmail(
    userId: number,
    accountId: number,
    emailId: number,
  ): Promise<void> {
    if (!(await this.emailRepository.deleteEmail(userId, accountId, emailId))) {
      throw this.emailNotFound(userId, emailId);
    }
  }

  /** Throws a 401 unless the token was sent to exactly this address of this user. */
  async checkVerificationToken(
    userId: number,
    emailId: number,
    token: string,
  ): Promise<void> {
    let decoded: Jwt;
    try {
      decoded = await this.tokenService.verify(
        token,
        TokenPurpose.EMAIL_VERIFICATION,
      );
    } catch {
      throw new UnauthorizedException('Invalid token');
    }
    const claims = decoded.payload as JwtPayload;
    if (claims.emailId !== emailId || claims.userId !== userId) {
      throw new UnauthorizedException('Invalid token');
    }
    setRequestUser(userId);
  }

  async verifyEmail(
    userId: number,
    emailId: number,
    token: string,
  ): Promise<void> {
    await this.checkVerificationToken(userId, emailId, token);
    if (!(await this.emailRepository.verifyEmail(userId, emailId))) {
      throw this.emailNotFound(userId, emailId);
    }
  }

  private async saveEmail(
    caller: JwtPayloadDto,
    email: string,
  ): Promise<(user_email & { user: user }) | null> {
    const { maxAssociatedEmails } = this.emailConfig;
    try {
      return await this.emailRepository.createEmail(
        caller.id,
        caller.account,
        email,
        maxAssociatedEmails,
      );
    } catch (error) {
      if (error instanceof LimitationExceedException) {
        throw new ConflictException(
          `Cannot add more than ${maxAssociatedEmails} emails`,
        );
      }
      if (error instanceof UniqueException) {
        throw new ConflictException('Email already exists');
      }
      throw error;
    }
  }

  private async sendVerificationEmail(
    email: user_email & { user: user },
  ): Promise<void> {
    const { verificationHost } = this.emailConfig;
    if (!verificationHost) {
      throw new ServiceUnavailableException('VERIFICATION_HOST is not set');
    }
    const userId = Number(email.userId);
    const emailId = Number(email.id);
    const token = await this.tokenService.sign(
      { userId, emailId },
      TokenPurpose.EMAIL_VERIFICATION,
      { expiresIn: VERIFICATION_TOKEN_TTL },
    );
    await this.mailingService.sendVerificationEmail(
      email.email,
      email.user.username,
      `${verificationHost}/user/${userId}/email/${emailId}/verify/${token}`,
    );
  }

  private emailNotFound(userId: number, emailId: number): NotFoundException {
    return new NotFoundException(
      `Email with id ${emailId} not found for user ${userId}`,
    );
  }

  private toDto(email: user_email): EmailAddressDto {
    return {
      id: Number(email.id),
      email: email.email,
      isPrimary: email.isPrimary,
      isVerified: email.isVerified,
      createdAt: email.createdAt,
      updatedAt: email.updatedAt,
    };
  }
}
