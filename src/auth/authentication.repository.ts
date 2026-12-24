import { Injectable, UnauthorizedException } from '@nestjs/common';
import { PrismaService } from '../data-access';
import {
  account,
  password,
  permission,
  refresh_session,
  refresh_token,
  role,
  role_permission,
  user,
  user_role,
  Prisma,
  privilege,
  single_sign_on_origin,
} from '../generated/prisma/client';
import { PasswordHash } from './auth.util';
import {
  generateRefreshToken,
  hashRefreshToken,
  REFRESH_TOKEN_REUSE_GRACE_MS,
  refreshTokenExpiry,
} from './refresh-token';

type transaction = Prisma.TransactionClient;

/** The plain token, which only the client keeps. */
export interface IssuedRefreshToken {
  token: string;
}

export type RefreshTokenRotation =
  | ({ outcome: 'rotated' } & IssuedRefreshToken)
  /** The token was replaced before, so someone else may have it: the caller must revoke the session. */
  | { outcome: 'reused' }
  /** A logout came first. */
  | { outcome: 'ended' };

/** `meta.modelName` is no help here: it is `user` for every row of the nested create. */
function isUsernameTaken(error: unknown): boolean {
  if (
    !(error instanceof Prisma.PrismaClientKnownRequestError) ||
    error.code !== 'P2002'
  ) {
    return false;
  }
  const meta = error.meta as {
    driverAdapterError?: { cause?: { constraint?: { index?: string } } };
  };
  return (
    meta?.driverAdapterError?.cause?.constraint?.index === 'user_username_key'
  );
}

@Injectable()
export class AuthenticationRepository {
  constructor(private readonly prismaService: PrismaService) {}

  async createUserAccount(
    username: string,
    salt: string,
    hash: string,
    iterations: number,
    pepperVersion: string,
    _email?: string,
  ): Promise<{
    user: user & { account: account };
    refreshToken: IssuedRefreshToken;
    permissions: permission[];
    userRole: user_role & { role: role };
  }> {
    return this.prismaService
      .$transaction(async (prisma) => {
        const user = await this.createUser(
          prisma,
          username,
          salt,
          hash,
          iterations,
          pepperVersion,
        );
        const permissions = await this.getPermissions(prisma);
        const userRole = await this.createAccountOwnerRole(
          prisma,
          user.id,
          user.accountId,
          permissions,
        );
        return {
          user,
          refreshToken: await this.createSession(prisma, user.id),
          permissions,
          userRole,
        };
      })
      .catch((error: unknown) => {
        // A concurrent signup can take the username after the service checked it
        throw isUsernameTaken(error)
          ? new UnauthorizedException('Username is already taken.')
          : error;
      });
  }

  private async getPermissions(prisma: transaction): Promise<permission[]> {
    return prisma.permission.findMany({ where: { grantedToOwners: true } });
  }

  private async createAccountOwnerRole(
    prisma: transaction,
    userId: bigint,
    accountId: bigint,
    permissions: permission[],
  ): Promise<user_role & { role: role }> {
    return prisma.user_role.create({
      data: {
        role: {
          create: {
            name: 'Account Owner',
            account: {
              connect: {
                id: accountId,
              },
            },
            rolePermissions: {
              create: permissions.map((permission) => ({
                permission: { connect: { id: permission.id } },
              })),
            },
          },
        },
        user: {
          connect: {
            id: userId,
          },
        },
      },
      include: {
        role: true,
      },
    });
  }

  private createUser(
    prisma: transaction,
    username: string,
    salt: string,
    password: string,
    iterations: number,
    pepperVersion: string,
    _email?: string,
  ): Promise<
    user & {
      account: account;
    }
  > {
    return prisma.user.create({
      data: {
        username: username,
        account: {
          create: {},
        },
        password: {
          create: {
            salt,
            password,
            iterations,
            pepperVersion,
          },
        },
      },
      include: {
        account: true,
      },
    });
  }

  getUserByUsername(username: string): Promise<user & { password: password }> {
    return this.prismaService.user.findUnique({
      where: { username },
      include: {
        password: true,
      },
    });
  }

  /** Matches on the old hash too, so a password changed in the meantime is not overwritten. */
  async replacePasswordHash(
    current: password,
    replacement: PasswordHash,
  ): Promise<boolean> {
    const { count } = await this.prismaService.password.updateMany({
      where: {
        id: current.id,
        password: current.password,
      },
      data: {
        salt: replacement.salt,
        password: replacement.hash,
        iterations: replacement.iterations,
        pepperVersion: replacement.pepperVersion,
      },
    });
    return count > 0;
  }

  /** What decides whether a user's access tokens are still accepted; null for a deleted user. */
  async getTokenStatus(
    userId: number,
  ): Promise<Pick<user, 'isBlocked' | 'tokenVersion'> | null> {
    return this.prismaService.user.findUnique({
      where: { id: BigInt(userId), isDeleted: false },
      select: { isBlocked: true, tokenVersion: true },
    });
  }

  /**
   * Starts a session next to the ones the user has on other devices. Returns null when
   * `passwordId`, the password that the user signed in with, was replaced in the meantime.
   */
  async startSession(
    userId: bigint,
    passwordId?: bigint,
  ): Promise<IssuedRefreshToken | null> {
    const expired = await this.prismaService.refresh_session.findMany({
      where: { userId, expiresAt: { lte: new Date() } },
      select: { id: true },
    });
    if (expired.length > 0) {
      // By id: a range on userId would also lock the live sessions, and can deadlock with a logout
      await this.prismaService.refresh_session.deleteMany({
        where: { id: { in: expired.map(({ id }) => id) } },
      });
    }
    if (passwordId === undefined) {
      return this.createSession(this.prismaService, userId);
    }
    return this.prismaService.$transaction(async (prisma) => {
      // Waits for a password change, which locks this row first and ends all sessions
      await prisma.$queryRaw`SELECT id FROM user WHERE id = ${userId} FOR UPDATE`;
      const current = await prisma.password.findFirst({
        where: { id: passwordId, userId },
        select: { id: true },
      });
      return current ? this.createSession(prisma, userId) : null;
    });
  }

  private async createSession(
    prisma: transaction,
    userId: bigint,
  ): Promise<IssuedRefreshToken> {
    const token = generateRefreshToken();
    const expiresAt = refreshTokenExpiry();
    await prisma.refresh_session.create({
      data: {
        user: { connect: { id: userId } },
        expiresAt,
        refreshTokens: {
          create: { tokenHash: hashRefreshToken(token), expiresAt },
        },
      },
    });
    return { token };
  }

  /** Ends the session the token belongs to, also when the token was used or has expired. */
  async endSession(userId: number, token: string): Promise<void> {
    this.assertTokenIsString(token);
    const found = await this.prismaService.refresh_token.findFirst({
      where: {
        tokenHash: hashRefreshToken(token),
        session: { userId: BigInt(userId) },
      },
    });
    if (!found) {
      throw new UnauthorizedException(
        'Refresh token does not exist or token mismatch',
      );
    }
    await this.revokeSession(BigInt(userId), found.sessionId);
  }

  /**
   * Ends one session, and revokes every access token issued to the user so far. Other
   * sessions of the user get a new access token with their next refresh.
   * Everything that locks these rows does so in the order user, session, tokens.
   */
  async revokeSession(userId: bigint, sessionId: bigint): Promise<void> {
    await this.prismaService.$transaction(async (prisma) => {
      await prisma.user.updateMany({
        where: { id: userId, isDeleted: false },
        data: { tokenVersion: { increment: 1 } },
      });
      await prisma.refresh_session.deleteMany({ where: { id: sessionId } });
    });
  }

  /**
   * Replaces a token returned by getRefreshToken. The first statement locks the session
   * row, which makes concurrent refreshes and logouts of one session wait for each other;
   * READ COMMITTED then shows what they did.
   */
  async rotateRefreshToken({
    id,
    sessionId,
  }: Pick<refresh_token, 'id' | 'sessionId'>): Promise<RefreshTokenRotation> {
    return this.prismaService.$transaction(
      async (prisma) => {
        const expiresAt = refreshTokenExpiry();
        const { count } = await prisma.refresh_session.updateMany({
          where: { id: sessionId },
          data: { expiresAt },
        });
        const current =
          count > 0 &&
          (await prisma.refresh_token.findUnique({ where: { id } }));
        if (!current) {
          return { outcome: 'ended' };
        }
        const now = Date.now();
        if (
          current.usedAt &&
          now - current.usedAt.getTime() > REFRESH_TOKEN_REUSE_GRACE_MS
        ) {
          return { outcome: 'reused' };
        }
        if (!current.usedAt) {
          await prisma.refresh_token.update({
            where: { id },
            data: { usedAt: new Date(now) },
          });
        }
        await prisma.refresh_token.deleteMany({
          where: { sessionId, expiresAt: { lte: new Date(now) } },
        });
        const token = generateRefreshToken();
        await prisma.refresh_token.create({
          data: {
            session: { connect: { id: sessionId } },
            tokenHash: hashRefreshToken(token),
            expiresAt,
          },
        });
        return { outcome: 'rotated', token };
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted },
    );
  }

  async getUserRolePermissions(
    id: bigint,
  ): Promise<(role_permission & { role: role; permission: permission })[]> {
    return this.prismaService.role_permission.findMany({
      where: {
        role: {
          userRole: {
            some: {
              userId: id,
            },
          },
        },
      },
      include: {
        permission: true,
        role: true,
      },
    });
  }

  async getUserRolesAndPermissions(userId: bigint): Promise<{
    roles: string[];
    permissions: { resource: string; privilege: privilege }[];
  }> {
    const res = await this.prismaService.user.findUnique({
      where: {
        id: userId,
      },
      select: {
        userRole: {
          select: {
            role: {
              select: {
                name: true,
                rolePermissions: {
                  select: {
                    permission: {
                      select: {
                        resource: true,
                        privilege: true,
                      },
                    },
                  },
                },
              },
            },
          },
        },
      },
    });
    return {
      roles: res.userRole.map((it) => it.role.name),
      permissions: res.userRole.reduce((acc, it) => {
        return acc.concat(it.role.rolePermissions.map((it) => it.permission));
      }, []),
    };
  }

  // Prisma reads an object as a filter and ignores undefined, so neither may reach a query
  private assertTokenIsString(token: unknown): void {
    if (typeof token !== 'string') {
      throw new UnauthorizedException('Invalid refresh token provided.');
    }
  }

  /**
   * Finds an unexpired token of this user, also one that was used before. Prisma reads
   * the token, the session and the user in separate queries, so a logout can come in
   * between: then the session is null here, or rotateRefreshToken finds it gone.
   */
  async getRefreshToken(
    userId: number,
    token: string,
  ): Promise<
    (refresh_token & { session: refresh_session & { user: user } }) | null
  > {
    this.assertTokenIsString(token);
    return this.prismaService.refresh_token.findFirst({
      where: {
        tokenHash: hashRefreshToken(token),
        expiresAt: { gt: new Date() },
        session: { userId: BigInt(userId) },
      },
      include: {
        session: { include: { user: true } },
      },
    });
  }

  async getUserByProviderId(
    single_sign_on_origin: single_sign_on_origin,
    id: string,
  ): Promise<
    user & {
      account: account;
    }
  > {
    return this.prismaService.user.findFirst({
      where: {
        third_party_auth: {
          some: {
            originId: id,
            origin: single_sign_on_origin,
          },
        },
      },
      include: {
        account: true,
      },
    });
  }

  /** For an address whose owner the SSO provider has verified: whoever added it did not. */
  private async removeUnverifiedEmail(
    prisma: transaction,
    email: string,
  ): Promise<void> {
    const unverified = await prisma.user_email.findFirst({
      where: { email, isVerified: false },
      select: { id: true },
    });
    if (unverified) {
      // By id: a delete by email that finds nothing locks a range, and can deadlock with another signup
      await prisma.user_email.deleteMany({
        where: { id: unverified.id, isVerified: false },
      });
    }
  }

  async createSsoUserAccount(
    single_sign_on_origin: single_sign_on_origin,
    id: string,
    email: string,
    username: string,
    firstName: string,
    lastName: string,
  ): Promise<{
    user: user & { account: account };
    refreshToken: IssuedRefreshToken;
    permissions: permission[];
    userRole: user_role & { role: role };
  }> {
    return this.prismaService.$transaction(async (prisma) => {
      await this.removeUnverifiedEmail(prisma, email);
      const user = await prisma.user.create({
        data: {
          username: username,
          firstName,
          lastName,
          isVerified: true,
          account: {
            create: {},
          },
          user_email: {
            create: {
              isVerified: true,
              isPrimary: true,
              email,
            },
          },
          third_party_auth: {
            create: {
              origin: single_sign_on_origin,
              originId: id,
            },
          },
        },
        include: {
          account: true,
          third_party_auth: true,
        },
      });
      const permissions = await this.getPermissions(prisma);
      const userRole = await this.createAccountOwnerRole(
        prisma,
        user.id,
        user.accountId,
        permissions,
      );
      return {
        user,
        refreshToken: await this.createSession(prisma, user.id),
        permissions,
        userRole,
      };
    });
  }

  /** An unverified address does not count: anybody can add one they do not own. */
  async isVerifiedEmailTaken(email: string): Promise<boolean> {
    return !!(await this.prismaService.user_email.findFirst({
      select: {
        id: true,
      },
      where: {
        email,
        isVerified: true,
      },
    }));
  }
}
