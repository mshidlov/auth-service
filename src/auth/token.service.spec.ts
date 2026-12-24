import { sign as signJwt } from 'jsonwebtoken';
import { AuthenticationConf } from './authentication.conf';
import { AuthenticationRepository } from './authentication.repository';
import { AuthenticationService } from './authentication.service';
import { REFRESH_TOKEN_LIFETIME_MS } from './refresh-token';
import { TOKEN_ISSUER, TokenPurpose } from './token-purpose';
import { TokenService } from './token.service';

const SECRET = 'unit-test-secret-of-at-least-32-bytes';
const claims = { id: 7, account: 1, roles: ['Owner'], permissions: [] };

describe('TokenService', () => {
  const service = new TokenService({
    jwt_secret: SECRET,
    jwt_expire_in: '1h',
  } as AuthenticationConf);
  const purposes = Object.values(TokenPurpose);

  it.each(purposes)(
    'verifies a %s token only for that purpose',
    async (own) => {
      const token = await service.sign({ id: 7 }, own);

      for (const purpose of purposes) {
        for (const read of ['verify', 'decode'] as const) {
          const result = service[read](token, purpose);
          if (purpose === own) {
            await expect(result).resolves.toMatchObject({
              payload: { id: 7, iss: TOKEN_ISSUER, aud: own },
            });
          } else {
            await expect(result).rejects.toThrow('jwt audience invalid');
          }
        }
      }
    },
  );

  it.each(['verify', 'decode'] as const)(
    '%s rejects another issuer, algorithm or secret',
    async (read) => {
      const audience = TokenPurpose.ACCESS;
      const tokens = [
        signJwt(claims, SECRET),
        signJwt(claims, SECRET, { audience, issuer: 'other' }),
        signJwt(claims, SECRET, {
          audience,
          issuer: TOKEN_ISSUER,
          algorithm: 'HS512',
        }),
        signJwt(claims, 'x'.repeat(32), { audience, issuer: TOKEN_ISSUER }),
      ];
      for (const token of tokens) {
        await expect(service[read](token, audience)).rejects.toThrow();
      }
    },
  );

  it('decode accepts an expired token, verify does not', async () => {
    const token = await service.sign(claims, TokenPurpose.ACCESS, {
      expiresIn: -10,
    });

    await expect(
      service.decode(token, TokenPurpose.ACCESS),
    ).resolves.toMatchObject({ payload: claims });
    await expect(service.verify(token, TokenPurpose.ACCESS)).rejects.toThrow(
      'jwt expired',
    );
  });

  describe('refresh and logout', () => {
    const getRefreshToken = jest.fn(async () => ({
      session: {
        user: { id: 7n, accountId: BigInt(claims.account), tokenVersion: 2 },
      },
    }));
    const endSession = jest.fn();
    const authentication = new AuthenticationService(null, service, {
      getRefreshToken,
      endSession,
      getUserRolesAndPermissions: async () => ({ roles: [], permissions: [] }),
      rotateRefreshToken: async () => ({ outcome: 'rotated', token: 'new' }),
    } as unknown as AuthenticationRepository);
    const refresh = (access_token: string) =>
      authentication.refresh({ cookies: { access_token, refresh_token: 'r' } });

    beforeEach(() => jest.clearAllMocks());

    it('refresh issues an access token from an expired one', async () => {
      const expired = await service.sign(claims, TokenPurpose.ACCESS, {
        expiresIn: -10,
      });

      const { access_token } = await refresh(expired);

      await expect(
        service.verify(access_token, TokenPurpose.ACCESS),
      ).resolves.toMatchObject({ payload: { id: 7, version: 2 } });
    });

    it('refresh rejects an access token older than the refresh token lifetime', async () => {
      const signedAgo = (ms: number): string =>
        signJwt(
          { ...claims, iat: Math.floor((Date.now() - ms) / 1000) },
          SECRET,
          { issuer: TOKEN_ISSUER, audience: TokenPurpose.ACCESS },
        );

      await expect(
        refresh(signedAgo(REFRESH_TOKEN_LIFETIME_MS - 60_000)),
      ).resolves.toBeDefined();
      await expect(
        refresh(signedAgo(REFRESH_TOKEN_LIFETIME_MS + 60_000)),
      ).rejects.toMatchObject({ status: 401 });
    });

    it.each([
      [
        'a reset token',
        () => service.sign(claims, TokenPurpose.PASSWORD_RESET),
      ],
      ['a token without a purpose', () => signJwt(claims, SECRET)],
      [
        'an incomplete payload',
        () => service.sign({ id: 7 }, TokenPurpose.ACCESS),
      ],
      ['garbage', () => 'garbage'],
    ])('both answer 401 for %s', async (_name, create) => {
      const token = await create();

      await expect(refresh(token)).rejects.toMatchObject({ status: 401 });
      await expect(authentication.logout(token, 'r')).rejects.toMatchObject({
        status: 401,
      });
      expect(getRefreshToken).not.toHaveBeenCalled();
      expect(endSession).not.toHaveBeenCalled();
    });
  });
});
