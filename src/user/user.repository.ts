import { Injectable } from '@nestjs/common';
import { PrismaService } from '../data-access';
import { user } from '../generated/prisma/client';

@Injectable()
export class UserRepository {
  constructor(private readonly prismaService: PrismaService) {}

  // BigInt() also rejects an undefined accountId, which Prisma would treat as "no filter"
  async getUser(id: number, accountId: number): Promise<user> {
    return this.prismaService.user.findUnique({
      where: {
        id: id,
        accountId: BigInt(accountId),
        isDeleted: false,
      },
    });
  }

  async updateUser(
    userId: number,
    accountId: number,
    user: Omit<
      user,
      | 'id'
      | 'username'
      | 'accountId'
      | 'isDeleted'
      | 'isVerified'
      | 'isBlocked'
      | 'tokenVersion'
      | 'updatedAt'
      | 'createdAt'
    >,
  ) {
    return this.prismaService.user.update({
      where: {
        id: userId,
        accountId: BigInt(accountId),
        isDeleted: false,
      },
      data: {
        ...user,
      },
    });
  }
}
