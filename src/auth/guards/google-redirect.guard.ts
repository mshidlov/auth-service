import { Injectable, Logger } from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';

/**
 * Guards the Google callback. A failed authentication leaves `request.user`
 * empty instead of throwing, so that the handler can send the browser to the
 * SSO error page.
 */
@Injectable()
export class GoogleRedirectGuard extends AuthGuard('google') {
  private readonly logger = new Logger(GoogleRedirectGuard.name);

  handleRequest<TUser>(
    err: Error | null,
    user: TUser | false,
    info?: { message?: string },
  ): TUser | null {
    if (err || !user) {
      const reason = err?.message || info?.message || 'unknown reason';
      this.logger.warn(`Google authentication failed: ${reason}`);
      return null;
    }
    return user;
  }
}
