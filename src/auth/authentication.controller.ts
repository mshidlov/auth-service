import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpException,
  HttpStatus,
  Logger,
  Post,
  Req,
  Res,
  UnauthorizedException,
  UseGuards,
} from '@nestjs/common';
import {
  LoginRequest,
  LoginResponse,
  SsoPayloadDto,
  SignupRequest,
} from './entities';
import { AuthenticationService } from './authentication.service';
import { Response, Request } from 'express';
import { ProfilePayload } from './decorators';
import { AuthGuard } from '@nestjs/passport';
import { AuthenticationConf } from './authentication.conf';
import { GoogleRedirectGuard } from './guards';
import {
  clearTokenCookies,
  readTokenCookies,
  setTokenCookies,
} from './token-cookies';
import { describeError } from '../logging/describe-error';
import { RateLimited } from '../rate-limit/rate-limit.decorator';

@Controller()
export class AuthenticationController {
  private readonly logger = new Logger(AuthenticationController.name);

  constructor(
    private readonly authenticationConf: AuthenticationConf,
    private readonly authenticationService: AuthenticationService,
  ) {}

  @Post('login')
  @RateLimited('login')
  async login(
    @Body() loginRequest: LoginRequest,
    @Res({ passthrough: true }) response: Response,
  ): Promise<LoginResponse> {
    try {
      // The username is not logged: people type passwords into that field by mistake.
      this.logger.log('Login attempt');
      const result = await this.authenticationService.login(loginRequest);
      setTokenCookies(response, result);
      this.logger.log(`Login successful for user ${result.user.id}`);
      return result;
    } catch (error) {
      this.logger.error(`Login failed: ${this.failureReason(error)}`);
      throw error;
    }
  }

  @Post('signup')
  @RateLimited('signup')
  async signup(
    @Body() signupRequest: SignupRequest,
    @Res({ passthrough: true }) response: Response,
  ): Promise<LoginResponse> {
    try {
      this.logger.log('Signup attempt');
      const result = await this.authenticationService.signup(
        signupRequest.password,
        signupRequest.username,
        signupRequest.email,
      );
      setTokenCookies(response, result);
      this.logger.log(`Signup successful for user ${result.user.id}`);
      return result;
    } catch (error) {
      this.logger.error(`Signup failed: ${this.failureReason(error)}`);
      throw error;
    }
  }

  @Post('logout')
  @HttpCode(HttpStatus.OK)
  async logout(
    @Req() req: Request,
    @Res({ passthrough: true }) response: Response,
  ): Promise<void> {
    this.logger.log('Logout attempt');
    const cookies = readTokenCookies(req);
    if (!cookies) {
      this.logger.log('Logout skipped: no token cookies');
      return;
    }
    try {
      const userId = await this.authenticationService.logout(
        cookies.access_token,
        cookies.refresh_token,
      );
      clearTokenCookies(response);
      this.logger.log(`Logout successful for user ${userId}`);
    } catch (error) {
      if (error instanceof UnauthorizedException) {
        // The session is already gone, and scripts cannot remove these cookies
        clearTokenCookies(response);
      }
      this.logger.error(`Logout failed: ${this.failureReason(error)}`);
      throw error;
    }
  }

  @Post('refresh')
  @RateLimited('refresh')
  @HttpCode(HttpStatus.OK)
  async refresh(
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<Omit<LoginResponse, 'user'>> {
    try {
      this.logger.log('Refresh attempt');
      const cookies = readTokenCookies(req);
      if (
        !cookies &&
        !(req.headers['x-refresh-token'] && req.headers.authorization)
      ) {
        throw new UnauthorizedException('Action is not allowed');
      }
      const { access_token, refresh_token } =
        await this.authenticationService.refresh({
          cookies,
          headers:
            req.headers.authorization && req.headers['x-refresh-token']
              ? {
                  access_token: req.headers.authorization,
                  refresh_token: req.headers['x-refresh-token'] as string,
                }
              : undefined,
        });
      setTokenCookies(res, { access_token, refresh_token });
      this.logger.log('Refresh successful');
      return {
        access_token,
        refresh_token,
      };
    } catch (error) {
      this.logger.error(`Refresh failed: ${this.failureReason(error)}`);
      throw error;
    }
  }

  /** Other errors, such as those of Prisma, can quote what the client sent. */
  private failureReason(error: unknown): string {
    if (error instanceof HttpException) {
      return error.message;
    }
    return error instanceof Error ? error.name : 'unknown error';
  }

  @Get('google/login')
  @UseGuards(AuthGuard('google'))
  async googleLogin() {
    // Initiates Google OAuth flow
  }

  @Get('google/signup')
  @UseGuards(AuthGuard('google'))
  async googleSignup() {
    // Initiates Google OAuth flow
  }

  @Get('google/redirect')
  @UseGuards(GoogleRedirectGuard)
  async googleAuthRedirect(
    @ProfilePayload() profile: SsoPayloadDto,
    @Res() res,
  ): Promise<void> {
    if (!profile?.id) {
      this.logger.error('Error in Google authentication: profile is empty');
      res.redirect(
        HttpStatus.FOUND,
        `${this.authenticationConf.sso_error_page_url}?message=Error in Google authentication`,
      );
      return;
    }

    try {
      const result = await this.authenticationService.sso('GOOGLE', profile);
      setTokenCookies(res, result);
      this.logger.log(
        `Google authentication successful for user ${result.user.id}`,
      );
      res.redirect(
        HttpStatus.FOUND,
        this.authenticationConf.sso_login_success_redirect_url,
      );
    } catch (error) {
      this.logger.error(
        `Error in Google authentication, google id ${profile.id}`,
        describeError(error),
      );
      res.redirect(
        HttpStatus.FOUND,
        `${this.authenticationConf.sso_error_page_url}?message=Error in Google authentication`,
      );
    }
  }
}
