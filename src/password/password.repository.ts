import { Injectable } from '@nestjs/common';
import { password, Prisma, user, user_email } from '../generated/prisma/client';
import { PrismaService } from '../data-access';
import { PasswordChangedException } from './exceptions';

/** An address that may reset the password of its user. */
export type ResetEmail = user_email & {
  user: user & { password: password | null };
};

@Injectable()
export class PasswordRepository {
  constructor(private readonly prismaService: PrismaService) {}

  async getResetEmail(email: string): Promise<ResetEmail | null> {
    return this.findResetEmail({ email: { equals: email } });
  }

  async getResetEmailById(emailId: number): Promise<ResetEmail | null> {
    return this.findResetEmail({ id: BigInt(emailId) });
  }

  // Anybody can add an address they do not own, so only verified ones count
  private findResetEmail(
    where: Prisma.user_emailWhereInput,
  ): Promise<ResetEmail | null> {
    return this.prismaService.user_email.findFirst({
      where: {
        ...where,
        isVerified: true,
        user: { isDeleted: false, isBlocked: false },
      },
      include: { user: { include: { password: true } } },
    });
  }

  /**
   * Replaces the password that the caller has checked, and ends the sessions of
   * the user.
   */
  async updatePassword(
    userId: number,
    salt: string,
    hashedPassword: string,
    iterations: number,
    pepperVersion: string,
    oldPassword: password | null,
  ): Promise<password> {
    const id = BigInt(userId);
    try {
      return await this.prismaService.$transaction(async (connection) => {
        // Whoever knew the old password must not stay signed in. The user row is locked
        // first, as everywhere; see AuthenticationRepository.revokeSession
        await connection.user.updateMany({
          where: { id, isDeleted: false },
          data: { tokenVersion: { increment: 1 } },
        });
        await connection.refresh_session.deleteMany({ where: { userId: id } });
        if (oldPassword) {
          const { count } = await connection.password.deleteMany({
            where: { id: oldPassword.id, userId: id },
          });
          if (count === 0) {
            throw new PasswordChangedException();
          }
          await connection.password_history.create({
            data: {
              id: oldPassword.id,
              userId: id,
              salt: oldPassword.salt,
              iterations: oldPassword.iterations,
              password: oldPassword.password,
              pepperVersion: oldPassword.pepperVersion,
              createdAt: oldPassword.createdAt,
              updatedAt: oldPassword.updatedAt,
            },
          });
        }
        return connection.password.create({
          data: {
            salt,
            password: hashedPassword,
            iterations,
            pepperVersion,
            user: { connect: { id } },
          },
        });
      });
    } catch (error) {
      // Two first passwords for a user without one: only one row can exist
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        throw new PasswordChangedException();
      }
      throw error;
    }
  }

  async getPasswordHistory(
    userId: number,
    limit: number = 5,
  ): Promise<password[]> {
    return this.prismaService.password_history.findMany({
      where: { userId: BigInt(userId) },
      take: limit - 1,
      orderBy: { createdAt: 'desc' },
    });
  }

  async getPassword(
    userId: number,
    accountId: number,
  ): Promise<(password & { user: user }) | null> {
    return this.prismaService.password.findFirst({
      where: {
        userId: BigInt(userId),
        user: {
          accountId: BigInt(accountId),
          isDeleted: false,
          isBlocked: false,
        },
      },
      include: { user: true },
    });
  }
}
