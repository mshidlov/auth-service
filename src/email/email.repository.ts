import { Injectable } from '@nestjs/common';
import { Prisma, user, user_email } from '../generated/prisma/client';
import { LimitationExceedException, UniqueException } from './exceptions';
import { PrismaService } from '../data-access';

/** Reads and deletes are scoped to the account of the caller. */
@Injectable()
export class EmailRepository {
  constructor(private readonly prismaService: PrismaService) {}

  /** Returns null when the user does not exist, or is blocked or deleted. */
  async createEmail(
    userId: number,
    accountId: number,
    email: string,
    maxEmails: number,
  ): Promise<(user_email & { user: user }) | null> {
    try {
      return await this.prismaService.$transaction(async (connection) => {
        const id = BigInt(userId);
        // The lock makes concurrent requests count one after the other
        const owners = await connection.$queryRaw<unknown[]>`
          SELECT id FROM user
          WHERE id = ${id} AND accountId = ${BigInt(accountId)}
            AND isDeleted = false AND isBlocked = false
          FOR UPDATE`;
        if (owners.length === 0) {
          return null;
        }
        const count = await connection.user_email.count({
          where: { userId: id },
        });
        if (count >= maxEmails) {
          throw new LimitationExceedException('Email limit exceeded for user');
        }
        return connection.user_email.create({
          data: {
            email,
            isPrimary: count === 0,
            user: { connect: { id } },
          },
          include: { user: true },
        });
      });
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        throw new UniqueException('Email already exists');
      }
      throw error;
    }
  }

  async getEmail(
    userId: number,
    accountId: number,
    emailId: number,
  ): Promise<user_email | null> {
    return this.prismaService.user_email.findFirst({
      where: {
        id: BigInt(emailId),
        userId: BigInt(userId),
        user: { accountId: BigInt(accountId), isDeleted: false },
      },
    });
  }

  /** Returns null when the account has no such user. */
  async getEmails(
    userId: number,
    accountId: number,
  ): Promise<user_email[] | null> {
    const owner = await this.prismaService.user.findFirst({
      where: {
        id: BigInt(userId),
        accountId: BigInt(accountId),
        isDeleted: false,
      },
      select: { user_email: true },
    });
    return owner?.user_email ?? null;
  }

  async deleteEmail(
    userId: number,
    accountId: number,
    emailId: number,
  ): Promise<boolean> {
    const { count } = await this.prismaService.user_email.deleteMany({
      where: {
        id: BigInt(emailId),
        userId: BigInt(userId),
        user: { accountId: BigInt(accountId), isDeleted: false },
      },
    });
    return count > 0;
  }

  async verifyEmail(userId: number, emailId: number): Promise<boolean> {
    const { count } = await this.prismaService.user_email.updateMany({
      where: {
        id: BigInt(emailId),
        userId: BigInt(userId),
        user: { isDeleted: false, isBlocked: false },
      },
      data: { isVerified: true },
    });
    return count > 0;
  }
}
