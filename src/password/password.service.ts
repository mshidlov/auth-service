import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { JwtPayloadDto } from '../auth/entities';
import { Jwt, JwtPayload, TokenService } from '../auth/token.service';
import { TokenPurpose } from '../auth/token-purpose';
import { PasswordRepository, type ResetEmail } from './password.repository';
import { PasswordConfig } from './password.config';
import { AuthUtils } from '../auth/auth.util';
import { containsIgnoringCase } from '../decorators';
import { UpdatePasswordDto } from './entities';
import { PasswordChangedException } from './exceptions';
import type { password, user } from '../generated/prisma/client';
import { describeError } from '../logging/describe-error';
import { setRequestUser } from '../logging/request-context';
import { MailingService } from '../notifications/mailing.service';

const RESET_TOKEN_TTL = '1h';

/**
 * Names the password that the token replaces. Every change creates a new
 * password row, so a token works once and only until the password changes.
 */
interface ResetClaims {
  emailId: number;
  passwordId: number | null;
}

@Injectable()
export class PasswordService {
  private readonly logger = new Logger(PasswordService.name);

  constructor(
    private readonly passwordConfig: PasswordConfig,
    private readonly passwordRepository: PasswordRepository,
    private readonly tokenService: TokenService,
    private readonly mailingService: MailingService,
    private readonly authUtils: AuthUtils,
  ) {}

  /**
   * Neither the result nor the time it takes may tell whether the address is
   * known, so the email is sent in the background.
   */
  async forgotPassword(email: string): Promise<void> {
    const resetEmail = await this.passwordRepository.getResetEmail(email);
    if (!resetEmail) {
      this.logger.log('No verified email of an active user matches');
      return;
    }
    setRequestUser(resetEmail.userId);
    void this.sendResetLink(resetEmail);
  }

  async resetPassword(
    token: string,
    newPassword: string,
  ): Promise<{ userId: number }> {
    const { emailId, passwordId } = await this.resetClaims(token);
    const resetEmail = await this.passwordRepository.getResetEmailById(emailId);
    if (!resetEmail || this.currentPasswordId(resetEmail) !== passwordId) {
      throw new UnauthorizedException('Invalid token');
    }
    const userId = Number(resetEmail.userId);
    setRequestUser(userId);
    const { user } = resetEmail;
    await this.replacePassword(user, user.password, newPassword);
    return { userId };
  }

  /** Users can only change their own password; others can use the reset link. */
  async updatePassword(
    caller: JwtPayloadDto,
    userId: number,
    { oldPassword, newPassword }: UpdatePasswordDto,
  ): Promise<void> {
    const current =
      caller.id === userId
        ? await this.passwordRepository.getPassword(userId, caller.account)
        : null;
    if (
      !current ||
      !(await this.authUtils.isPasswordCorrect(current, oldPassword))
    ) {
      throw new ForbiddenException(`Cannot update password for user ${userId}`);
    }
    await this.replacePassword(current.user, current, newPassword);
  }

  private async sendResetLink(resetEmail: ResetEmail): Promise<void> {
    const subject = `for email ${resetEmail.id} of user ${resetEmail.userId}`;
    try {
      const { resetPasswordPageUrl } = this.passwordConfig;
      if (!resetPasswordPageUrl) {
        throw new ServiceUnavailableException(
          'PASSWORD_RESET_PAGE_URL is not set',
        );
      }
      const claims: ResetClaims = {
        emailId: Number(resetEmail.id),
        passwordId: this.currentPasswordId(resetEmail),
      };
      const link = new URL(resetPasswordPageUrl);
      link.searchParams.set(
        'identity',
        await this.tokenService.sign(claims, TokenPurpose.PASSWORD_RESET, {
          expiresIn: RESET_TOKEN_TTL,
        }),
      );
      await this.mailingService.sendResetPassword(
        resetEmail.email,
        resetEmail.user.username,
        link.href,
      );
      this.logger.log(`Sent the reset link ${subject}`);
    } catch (error) {
      this.logger.error(
        `Failed to send the reset link ${subject}`,
        describeError(error),
      );
    }
  }

  private async resetClaims(token: string): Promise<ResetClaims> {
    let decoded: Jwt;
    try {
      decoded = await this.tokenService.verify(
        token,
        TokenPurpose.PASSWORD_RESET,
      );
    } catch {
      throw new UnauthorizedException('Invalid token');
    }
    const { emailId, passwordId } = decoded.payload as JwtPayload & ResetClaims;
    if (typeof emailId !== 'number') {
      throw new UnauthorizedException('Invalid token');
    }
    return { emailId, passwordId };
  }

  /** Null for a user who only signs in with Google. */
  private currentPasswordId({ user }: ResetEmail): number | null {
    return user.password ? Number(user.password.id) : null;
  }

  private async replacePassword(
    user: user,
    current: password | null,
    newPassword: string,
  ): Promise<void> {
    // Signup checks this in its DTO, but these requests do not carry the username
    if (containsIgnoringCase(newPassword, user.username)) {
      throw new BadRequestException(
        'newPassword must not contain the username',
      );
    }
    const userId = Number(user.id);
    const history = await this.passwordRepository.getPasswordHistory(userId);
    if (await this.isPasswordReused([current, ...history], newPassword)) {
      throw new ConflictException('Password already used');
    }
    const { salt, hash, iterations, pepperVersion } =
      await this.authUtils.hashPassword(newPassword);
    try {
      await this.passwordRepository.updatePassword(
        userId,
        salt,
        hash,
        iterations,
        pepperVersion,
        current,
      );
    } catch (error) {
      if (error instanceof PasswordChangedException) {
        throw new ConflictException('Password was changed in the meantime');
      }
      throw error;
    }
  }

  private async isPasswordReused(
    // An account created through Google has no current password.
    previousPasswords: (password | null)[],
    newPassword: string,
  ): Promise<boolean> {
    for (const previous of previousPasswords) {
      if (
        previous &&
        (await this.authUtils.isPasswordCorrect(previous, newPassword))
      ) {
        return true;
      }
    }
    return false;
  }
}
