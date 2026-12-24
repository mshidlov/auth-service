import {
  ForbiddenException,
  Injectable,
  Logger,
  UnauthorizedException,
} from '@nestjs/common';
import {
  LoginRequest,
  LoginResponse,
  PermissionsDto,
  PrivilegeEnum,
  SsoPayloadDto,
} from './entities';
import { AuthUtils } from './auth.util';
import { Jwt, TokenService } from './token.service';
import { TokenPurpose } from './token-purpose';
import {
  AccessTokenClaims,
  parseAccessTokenPayload,
} from './access-token-payload';
import { describeError } from '../logging/describe-error';
import { setRequestUser } from '../logging/request-context';
import {
  AuthenticationRepository,
  IssuedRefreshToken,
} from './authentication.repository';
import { REFRESH_TOKEN_LIFETIME_MS } from './refresh-token';
import type {
  password,
  permission,
  privilege,
  user,
  account,
  user_role,
  role,
} from '../generated/prisma/client';

@Injectable()
export class AuthenticationService {
  private readonly logger = new Logger(AuthenticationService.name);
  private readonly configurations: {
    emails: {
      verificationTokenTTL: number;
      verificationIsRequired: boolean;
      verificationLocation: string;
    };
  } = {
    emails: {
      verificationTokenTTL: 60 * 60 * 24,
      verificationIsRequired: false,
      verificationLocation: 'http://localhost:3000',
    },
  };

  constructor(
    private readonly authUtils: AuthUtils,
    private readonly tokenService: TokenService,
    private readonly authenticationRepository: AuthenticationRepository,
  ) {}

  async login(loginRequest: LoginRequest): Promise<LoginResponse> {
    const user = await this.authenticationRepository.getUserByUsername(
      loginRequest.username,
    );
    // For the log only: the response must not tell that the user exists
    setRequestUser(user?.id);
    if (!(await this.isLoginAccepted(user, loginRequest.password))) {
      throw new UnauthorizedException('Invalid login credentials provided.');
    }

    if (this.configurations.emails.verificationIsRequired && !user.isVerified) {
      throw new ForbiddenException('Please validate your email');
    }

    await this.upgradePasswordHash(user.password, loginRequest.password);

    const refreshToken = await this.authenticationRepository.startSession(
      user.id,
      user.password.id,
    );
    if (!refreshToken) {
      throw new UnauthorizedException('Invalid login credentials provided.');
    }
    const permissionsAndRoles =
      await this.authenticationRepository.getUserRolesAndPermissions(user.id);
    const JWT: string = await this.signToken(
      user,
      permissionsAndRoles.roles,
      permissionsAndRoles.permissions,
    );
    return {
      access_token: JWT,
      refresh_token: refreshToken.token,
      user: {
        id: Number(user.id),
        account: {
          id: Number(user.accountId),
          name: '',
        },
        username: user.username,
        firstName: user.firstName,
        lastName: user.lastName,
        roles: permissionsAndRoles.roles,
      },
    };
  }

  /**
   * The password is missing for an unknown username and for accounts that only use Google.
   * A rejection that was cheap to reach gets an extra hash: otherwise a fast answer
   * would tell which usernames exist, or that the password of a blocked account is right.
   */
  private async isLoginAccepted(
    found: (user & { password: password }) | null,
    attempt: string,
  ): Promise<boolean> {
    const saved = found?.password;
    const accepted =
      !!saved &&
      (await this.authUtils.isPasswordCorrect(saved, attempt)) &&
      !found.isBlocked &&
      !found.isDeleted;
    if (!accepted && (!saved || this.authUtils.isCheapToCheck(saved))) {
      await this.authUtils.hashPassword(attempt);
    }
    return accepted;
  }

  /** Replaces an outdated hash while the plain password is at hand; never fails the login. */
  private async upgradePasswordHash(
    saved: password,
    plainPassword: string,
  ): Promise<void> {
    if (!this.authUtils.needsRehash(saved)) {
      return;
    }
    try {
      const replaced = await this.authenticationRepository.replacePasswordHash(
        saved,
        await this.authUtils.hashPassword(plainPassword),
      );
      if (replaced) {
        this.logger.log(`Upgraded the password hash of user ${saved.userId}`);
      }
    } catch (error) {
      this.logger.error(
        `Failed to upgrade the password hash of user ${saved.userId}: ${error.message}`,
      );
    }
  }

  async signup(
    password: string,
    username: string,
    email?: string,
  ): Promise<LoginResponse> {
    const existing =
      await this.authenticationRepository.getUserByUsername(username);
    if (existing) {
      setRequestUser(existing.id);
      throw new UnauthorizedException('Username is already taken.');
    }

    const { salt, hash, iterations, pepperVersion } =
      await this.authUtils.hashPassword(password);

    const { user, refreshToken, userRole, permissions } =
      await this.authenticationRepository.createUserAccount(
        username,
        salt,
        hash,
        iterations,
        pepperVersion,
        email,
      );

    this.logger.log(`Created user with id ${user.id}`);
    return this.loginNewUser(user, refreshToken, [userRole], permissions);
  }

  /** Ends the session of the token's own user, and returns that user's id. */
  async logout(access_token: string, refresh_token: string): Promise<number> {
    const { id } = await this.tokenPayload(access_token);
    try {
      await this.authenticationRepository.endSession(id, refresh_token);
      return id;
    } catch (error) {
      this.logger.error(`User ${id} failed logout`, describeError(error));
      throw error;
    }
  }

  private async tokenPayload(
    jwt: string,
    maxAge?: number,
  ): Promise<AccessTokenClaims> {
    let decoded: Jwt;
    try {
      decoded = await this.tokenService.decode(
        jwt,
        TokenPurpose.ACCESS,
        maxAge,
      );
    } catch {
      throw new UnauthorizedException('Invalid token provided.');
    }
    const payload = parseAccessTokenPayload(decoded?.payload);
    setRequestUser(payload.id);
    return payload;
  }

  private extractJwtTokenFromHeader(authorization: string): string {
    if (!authorization) {
      throw new UnauthorizedException('Authorization header is missing');
    }
    const parts = authorization.split(' ');
    if (parts.length !== 2) {
      throw new UnauthorizedException('Invalid authorization header');
    }
    if (parts[0].toLowerCase() !== 'bearer') {
      throw new UnauthorizedException('Invalid authorization header');
    }
    return parts[1];
  }

  async refresh(param: {
    cookies?: {
      access_token: string;
      refresh_token: string;
    };
    headers?: {
      access_token: string;
      refresh_token: string;
    };
  }): Promise<{ access_token: string; refresh_token: string }> {
    const access_token =
      param?.cookies?.access_token ||
      this.extractJwtTokenFromHeader(param?.headers?.access_token);
    const refresh_token =
      param?.cookies?.refresh_token || param?.headers?.refresh_token;
    // Issued together with a refresh token, so it cannot be of use for longer than that one
    const { id } = await this.tokenPayload(
      access_token,
      REFRESH_TOKEN_LIFETIME_MS / 1000,
    );
    const current = await this.authenticationRepository.getRefreshToken(
      id,
      refresh_token,
    );
    // The session is missing when a logout deleted it while the token was being read
    if (!current?.session) {
      throw new UnauthorizedException('Invalid refresh token provided.');
    }
    const { user } = current.session;
    if (user.isBlocked || user.isDeleted) {
      // Otherwise the session would come back when the user is unblocked
      await this.authenticationRepository.revokeSession(
        user.id,
        current.sessionId,
      );
      throw new UnauthorizedException('Invalid refresh token provided.');
    }
    if (this.configurations.emails.verificationIsRequired && !user.isVerified) {
      throw new UnauthorizedException('Invalid refresh token provided.');
    }

    const { roles, permissions } =
      await this.authenticationRepository.getUserRolesAndPermissions(user.id);
    const newAccessToken = await this.signToken(user, roles, permissions);
    // Last, so that a failure above does not use up the token
    const rotation =
      await this.authenticationRepository.rotateRefreshToken(current);
    if (rotation.outcome !== 'rotated') {
      if (rotation.outcome === 'reused') {
        await this.authenticationRepository.revokeSession(
          user.id,
          current.sessionId,
        );
        this.logger.warn(
          `A used refresh token was presented again: ended session ${current.sessionId} of user ${id}`,
        );
      }
      throw new UnauthorizedException('Invalid refresh token provided.');
    }
    return { access_token: newAccessToken, refresh_token: rotation.token };
  }

  private convertPermissionsToPermissionsDto(
    permissions: { resource: string; privilege: privilege }[],
  ): PermissionsDto[] {
    return Object.entries(
      permissions.reduce(
        (acc, current) => {
          (acc[current.resource] = acc[current.resource] || []).push(current);
          return acc;
        },
        {} as Record<string, { resource: string; privilege: privilege }[]>,
      ),
    ).map(([key, value]) => {
      return {
        r: key,
        // The database values are the PrivilegeEnum values (C/R/U/D)
        p: value.map((it) => it.privilege as PrivilegeEnum),
      };
    });
  }

  private async signupSso(provider: 'GOOGLE', profile: SsoPayloadDto) {
    await this.ensureEmailIsUnique(profile.email);

    const { user, refreshToken, userRole, permissions } =
      await this.createSsoUserAccount(provider, profile);

    return this.loginNewUser(user, refreshToken, [userRole], permissions);
  }

  private async ensureEmailIsUnique(email: string) {
    if (await this.authenticationRepository.isVerifiedEmailTaken(email)) {
      throw new UnauthorizedException('Email is already taken.');
    }
  }

  private async createSsoUserAccount(
    provider: 'GOOGLE',
    profile: SsoPayloadDto,
  ): Promise<{
    user: user & { account: account };
    refreshToken: IssuedRefreshToken;
    permissions: permission[];
    userRole: user_role & { role: role };
  }> {
    return this.authenticationRepository.createSsoUserAccount(
      provider,
      profile.id,
      profile.email,
      profile.username,
      profile.firstName,
      profile.lastName,
    );
  }

  private async signToken(
    user: Pick<user, 'id' | 'accountId' | 'tokenVersion'>,
    roles: string[],
    permissions: { resource: string; privilege: privilege }[],
  ): Promise<string> {
    const permissionsDto = this.convertPermissionsToPermissionsDto(permissions);
    return await this.tokenService.sign(
      {
        id: Number(user.id),
        account: Number(user.accountId),
        roles,
        permissions: permissionsDto,
        version: user.tokenVersion,
      },
      TokenPurpose.ACCESS,
    );
  }

  private async loginSsoUser(ssoUser: user): Promise<LoginResponse> {
    const { id, accountId, username, firstName, lastName } = ssoUser;
    const refreshToken = await this.authenticationRepository.startSession(id);
    const permissionsAndRoles =
      await this.authenticationRepository.getUserRolesAndPermissions(id);
    const { roles, permissions } = permissionsAndRoles;

    return {
      access_token: await this.signToken(ssoUser, roles, permissions),
      refresh_token: refreshToken.token,
      user: {
        id: Number(id),
        account: {
          id: Number(accountId),
          name: '',
        },
        username,
        firstName,
        lastName,
        roles,
      },
    };
  }

  private async loginNewUser(
    user: user & { account: account },
    refreshToken: IssuedRefreshToken,
    roles: (user_role & { role: role })[],
    permissions: permission[],
  ): Promise<LoginResponse> {
    setRequestUser(user.id);
    const mappedRoles = roles.map((it) => it.role.name);
    return {
      access_token: await this.signToken(user, mappedRoles, permissions),
      refresh_token: refreshToken.token,
      user: {
        id: Number(user.id),
        account: {
          id: Number(user.accountId),
          name: user.account.name,
        },
        username: user.username,
        firstName: user.firstName,
        lastName: user.lastName,
        roles: mappedRoles,
      },
    };
  }

  async sso(
    provider: 'GOOGLE',
    profile: SsoPayloadDto,
  ): Promise<LoginResponse> {
    // Accounts are created as verified, and the email becomes the username
    if (!profile.verified) {
      throw new UnauthorizedException(
        'Email is not verified by the SSO provider.',
      );
    }
    const user = await this.authenticationRepository.getUserByProviderId(
      provider,
      profile.id,
    );
    setRequestUser(user?.id);
    if (user?.isBlocked || user?.isDeleted) {
      throw new UnauthorizedException('User is blocked or deleted.');
    }
    if (user) {
      this.logger.log(
        `SSO login, user ${user.id}, ${provider} id ${profile.id}`,
      );
      return this.loginSsoUser(user);
    }
    this.logger.log(`SSO signup, ${provider} id ${profile.id}`);
    return this.signupSso(provider, profile);
  }
}
