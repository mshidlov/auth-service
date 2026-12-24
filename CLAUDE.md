# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

General-purpose authentication server: NestJS 12 REST API (Express 5), Prisma 7 on MySQL (through the `@prisma/adapter-mariadb` driver adapter), Passport (JWT + Google OAuth2). Node 24 (`engines` requires >= 24.15; CI uses 24.x). The app itself is still CommonJS; Nest 12 packages are ESM-only and are loaded through Node's `require(esm)`.

## Commands

```bash
npm ci
npm run db:generate          # prisma generate -> src/generated/prisma (gitignored); run after a fresh install and after editing prisma/schema.prisma
npm run db:migrate           # prisma migrate dev (needs a reachable MySQL in DATABASE_URL)
npm run build                # prisma generate (prebuild hook) + nest build -> dist/
npm run start:dev            # watch mode; listens on fixed port 8080
npm run lint                 # eslint, read-only (CI runs this)
npm run lint:fix             # eslint --fix (rewrites files)
npm run test:lint-rules      # tests for the project's own rules in eslint-rules/
npm run format:check         # prettier --check, read-only (CI runs this)
npm run format               # prettier --write (rewrites files)
npm test                     # jest (run as node --experimental-vm-modules ...), rootDir=src, matches *.spec.ts
npm test -- src/path/to/file.spec.ts -t "test name"   # single test
npm run test:migrations      # applies prisma/migrations to a real MySQL; the DATABASE_URL user must be allowed to create databases
npm run test:e2e             # same, with --config test/jest-e2e.json (needs a migrated MySQL in DATABASE_URL)
```

State of these commands as of writing (verified):

- **Build** passes.
- **Unit tests**: specs sit next to the code they cover (`src/**/*.spec.ts`); `npm test` passes. `@suites/unit` (with `@suites/doubles.jest` and `@suites/di.nestjs`; the successor of Automock) is the installed mocking helper. Jest can only `require()` the ESM-only Nest 12 packages on Node >= 24.9 **with** `--experimental-vm-modules`, which is why the test scripts call `node --experimental-vm-modules node_modules/jest/bin/jest.js`; a bare `npx jest` fails with "Must use import to load ES Module". The jest config writes `html-report/` through `jest-html-reporters`; CI publishes it to GitHub Pages.
- **E2E**: `test/app.e2e-spec.ts` boots the full `AppModule` and drives signup, login, refresh and logout over HTTP. All its requests come from one address, so `test/e2e-env.ts` raises the signup rate limit; the other limits keep their defaults. It needs `DATABASE_URL` pointing to a throwaway MySQL database with the migrations applied (`npx prisma migrate deploy`), and leaves its users behind there; `test/shared-rate-limit.e2e-spec.ts` (two instances) and `test/redis-outage.e2e-spec.ts` also need `E2E_REDIS_URL`, a throwaway Redis; `test/e2e-env.ts` fills in placeholders for the other required variables. `main.ts` is not run, so the spec repeats its `installMiddleware` call and validation pipe: keep them in step.
- **Lint/format**: both checks pass. ESLint uses typescript-eslint's type-checked rules, so run `npm run db:generate` first; without the generated client it reports false `no-unsafe-*` errors. Prettier runs separately, not through ESLint. The project's conventions are ESLint rules too (`eslint-rules/config.js`, custom ones under `local/`). Violations that predate a rule are frozen in `eslint-suppressions.json` as a count per file and rule, so replacing an old violation with a new one of the same rule goes unnoticed: never add to it to get new code past the linter. After fixing old ones, `npm run lint` fails until you run `npm run lint -- --prune-suppressions`. Intentionally unused parameters are prefixed with `_` (`argsIgnorePattern`).
- **Lint hook**: `.claude/settings.json` runs `.claude/hooks/lint-edited-file.mjs` after each `Edit`/`Write`. It formats and lints that one file and reports errors back to Claude. Edits made through a shell command do not trigger it.
- **Docker**: `docker build .` builds the production image. CI builds it on every PR and loads the compiled app in it, without starting the server.

- **Overrides**: `overrides` in `package.json` force patched `glob`, `minimatch`, `effect` and `mysql2` under the dev tooling (Jest, Nest CLI, Prisma CLI) so `npm audit` stays clean. Drop an entry once the tool depends on a fixed version itself.
- **Held back**: `typescript` stays on 6.x (ts-jest, typescript-eslint, `@nestjs/swagger` and `@nestjs/schematics` do not accept 7 yet), which also keeps `ts-loader` on 9.x. `prisma`'s `latest` dist-tag is an 8.0 release candidate; keep `prisma` on the same version as `@prisma/client`.

CI (`.github/workflows/code-validation.yaml`, on PRs): `npm ci` → build → test → test:lint-rules → lint → format check, plus parallel jobs that run `test:migrations` and `test:e2e` against MySQL 8.4 and build the Docker image. No step rewrites files.

## Runtime configuration

There is no `ConfigModule.forRoot()` and no dotenv: the app does **not** load `.env`. Variables must be in the real process environment (`ConfigService.get` falls back to `process.env`; `JwtModule.register` and `JwtStrategy` read `process.env` directly at import time). The Prisma CLI reads its connection URL from `prisma.config.ts`, which loads `.env` with `process.loadEnvFile()` (Prisma 7 no longer does that itself).

| Variable | Used by | Notes |
| --- | --- | --- |
| `DATABASE_URL` | `PrismaService` | Must look like `mysql://user:password@host:port/db`. `src/data-access/database-url.ts` turns it into `PrismaMariaDb` driver options. The password is passed raw (not percent-decoded) and may contain `:` and `@`, but not `/`, `?` or `#`. Query parameters use Prisma's names: `connection_limit`, `connect_timeout`, `pool_timeout`, `socket_timeout`, `socket`, and for TLS `sslaccept` (`strict` / `accept_invalid_certs`), `sslcert` (CA), `sslidentity` + `sslpassword` (PKCS#12); relative certificate paths resolve against `./prisma`. Any other parameter fails the boot instead of being ignored. Boot crashes if unset, and `onModuleInit` runs `SELECT 1` so an unreachable database also fails the boot. With `NODE_ENV=production` the boot also fails unless the URL has `sslaccept=strict`, a non-empty `socket`, or a loopback host (`src/data-access/database-tls.ts`). With `strict`, a server certificate that is not from a public CA (such as MariaDB's self-signed default) needs `sslcert`. |
| `DATABASE_ALLOW_INSECURE` | `PrismaService` | Only the exact value `true` counts: lets production connect without verified TLS, with a warning at boot. For databases on a trusted private network. |
| `JWT_SECRET`, `JWT_EXPIRES_IN` | `AuthenticationConf`, `TokenService`, `JwtStrategy` | Boot fails if `JWT_SECRET` is unset or shorter than 32 bytes. `JWT_EXPIRES_IN` is the access token lifetime as a time span with a unit (`15m`, `1h`); a number without a unit is read as milliseconds, with a warning. It is also the default for email verification and password reset tokens (not wired in yet). Boot fails if it is unset, not a valid time span or under 1 second. Above 1 hour the boot only logs a warning: services that verify tokens themselves accept a revoked token until it expires. |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_REDIRECT_URL` | `GoogleStrategy` | Required at boot even if Google login is unused. `GOOGLE_REDIRECT_URL` must be on the same host as the `/google/login` link users open, because the OAuth state cookie is host-only. |
| `SSO_LOGIN_SUCCESS_REDIRECT_URL`, `SSO_ERROR_PAGE_URL` | Google redirect handler | |
| `CORS_ORIGIN` | `main.ts` (`src/cors-options.ts`) | Comma-separated list of exact origins (`scheme://host[:port]`); an invalid entry fails the boot. Only listed origins get `Access-Control-Allow-Credentials` and may change state with the token cookies (see CSRF below); that works for same-site origins only, because `SameSite=Lax` keeps the cookies from other sites and `capacitor://` apps, which must send tokens in headers. Unset or `*` allows any origin without credentials, and fails the boot when `NODE_ENV=production` (which the Docker image sets). |
| `TRUST_PROXY` | `main.ts` (`src/trust-proxy.ts`, applied in `src/install-middleware.ts`) | Number of proxies in front of the service (1-10), or a comma-separated list of their addresses/subnets. Needed behind a proxy for the client address in the logs to be right, and for the rate limits: without it all clients share the proxy's address and are blocked together (the first request with `X-Forwarded-For` logs a warning); the service must then be reachable only through that proxy. Unset trusts nothing; `true`, subnets wider than `/8` (IPv4) or `/7` (IPv6) and other invalid values fail the boot. A proxy that writes `address:port` into `X-Forwarded-For` makes the logs show `ip=unknown`. |
| `RATE_LIMIT_LOGIN_ADDRESS` (`20/60`), `RATE_LIMIT_LOGIN_USERNAME_ADDRESS` (`5/900`), `RATE_LIMIT_LOGIN_USERNAME` (`50/900`), `RATE_LIMIT_SIGNUP_ADDRESS` (`10/3600`), `RATE_LIMIT_REFRESH_ADDRESS` (`30/60`) | `RateLimitConfig` | Optional, `<count>/<seconds>` with the defaults in parentheses; see Rate limiting below. An invalid value fails the boot, and there is no value that turns a limit off. |
| `REDIS_URL` | `RateLimitConfig` | `redis[s]://[[user]:password@]host[:port][/database]`; holds the rate limit counters for all instances. Required when `NODE_ENV=production`. Use `rediss://` outside a trusted network. The server must be a single endpoint, not a Redis Cluster, and should run with `maxmemory-policy noeviction`: any other policy can drop the counter of a blocked client. An unreachable Redis does not fail the boot. |
| `RATE_LIMIT_SINGLE_INSTANCE` | `RateLimitConfig` | Only the exact value `true` counts: lets production start without `REDIS_URL`, with counters in memory. Never set it with more than one instance, because each would allow the full limits. |
| `PASSWORD_PEPPER` | `AuthenticationConf`, `AuthenticationModule` | Optional secret mixed into password hashes. Once set it must never change or be removed: passwords hashed with it could no longer be checked. |
| `GLOBAL_PREFIX` | `main.ts` | Optional prefix for all routes. Swagger UI is served at `/api`. |
| `EMAIL_USER`, `EMAIL_PASS` | `MailingConfig` | Gmail account that sends the emails. Unset logs a warning at boot, and no email is sent. |
| `VERIFICATION_HOST` | `EmailConfig` | Public http(s) URL of this service including `GLOBAL_PREFIX`; verification links start with it. Unset means no verification email; an invalid URL fails the boot. |
| `MAX_ASSOCIATED_EMAILS` | `EmailConfig` | Emails per user, default 5. |
| `PASSWORD_RESET_PAGE_URL` | `PasswordConfig` | Page of the frontend that receives the reset token as the `identity` query parameter and sends it to `POST /user/password/reset`. Unset means no reset email; an invalid URL fails the boot. |

## Architecture

### What is actually wired

`AppModule` imports `GlobalConfigurationsModule` (global; exports `AuthenticationConf`), `DataAccessModule` (global; exports `PrismaService`), `AuthenticationModule` (exports `TokenService` and `AuthUtils`), `UserModule`, `EmailModule` and `PasswordModule` (both import `NotificationsModule` for `MailingService`), and registers `JwtStrategy`, `GoogleStrategy`, and `JwtGuard`.

`src/gaurds/` and `src/test.js` are empty.

### Feature layout

Each feature directory follows `*.controller.ts` → `*.service.ts` → `*.repository.ts`, with `entities/` holding request/response DTOs (class-validator + `@nestjs/swagger` decorators) and `*.config.ts` wrapping `ConfigService` (`authentication.conf.ts` is an older name that lint rejects for new files). Repositories are the only layer that talks to Prisma; ESLint enforces this (`no-restricted-imports`), and other files may only `import type` Prisma models. Controllers log attempt/success/failure around each service call and rethrow. Never log tokens, secrets, submitted usernames or email addresses. Database errors quote submitted values in their message and metadata: where a query writes such values, log `describeError(error)` (`src/logging`) instead of the error. `main.ts` installs `SingleLineLogger` (`src/logging`), which escapes control characters in messages; `console.*` bypasses it, so log through Nest's `Logger`. During a request it starts each message with `request=<id> ip=<client> user=<id or ->` (`src/logging/request-context.ts`); the id is generated by the server and returned as `X-Request-Id`. Services call `setRequestUser()` once the user is known: it names the account concerned, not a proven identity, and must never influence a response.

`PrismaService` is provided globally by `DataAccessModule`, but `AuthenticationModule` and `UserModule` also list it in their own `providers`, creating extra client instances.

### Authentication flow (`src/auth`)

- Routes (controller has no path prefix): `POST /login`, `POST /signup`, `POST /logout`, `POST /refresh`, `GET /google/login`, `GET /google/signup`, `GET /google/redirect`.
- **Tokens**: the access token is a JWT signed by `TokenService`, which wraps the raw `jsonwebtoken` package (a transitive dependency via `@nestjs/jwt`, not listed in `package.json`) rather than Nest's `JwtService`. The refresh token is an opaque random hex string; the database only has its SHA-256 (`src/auth/refresh-token.ts`). Every login creates a `refresh_session` row, which ends after 7 days without a refresh. Every refresh marks the token as used and adds a new one to the session. A used token still works for 10 seconds (simultaneous tabs, lost responses); after that, presenting it ends the session. Deleting a `refresh_session` ends it: logout does so for its own session only, a password change for all sessions of the user. Lock rows in the order user, session, tokens, or concurrent requests deadlock. Both tokens are returned in the body and set as cookies named `__Host-access_token` and `__Host-refresh_token` (`HttpOnly; Secure; SameSite=Lax`, 7 days, restarted by every refresh; `src/auth/token-cookies.ts`).
- **Token purpose**: every JWT is HS256 with `iss: auth-service` and an `aud` from `TokenPurpose` (`src/auth/token-purpose.ts`): access, email verification or password reset. `TokenService.sign` / `verify` / `decode` require the purpose, and `JwtStrategy` accepts only access tokens. Services that verify access tokens themselves must check `iss` and `aud: auth-service:access`. Access-token claims are validated against `AccessTokenClaims`; a malformed payload gets 401.
- **Revocation**: access tokens carry `user.tokenVersion` as `version` (missing counts as 0). `JwtStrategy` reads the user on every guarded request and answers 401 when the version differs or the user is blocked, deleted or gone. Logout, a password change, the reuse of a refresh token and a refresh by a blocked user raise `tokenVersion`, which ends the user's access tokens on every device; the user's other sessions get a new one with their next refresh. Increment it wherever tokens issued earlier must stop working. Services that verify access tokens themselves do not see this, so keep `JWT_EXPIRES_IN` short.
- **Reading tokens**: `JwtStrategy` takes the JWT from the `__Host-access_token` cookie first, then `Authorization: Bearer`. `/refresh` accepts either the cookie pair or `Authorization` + `x-refresh-token` headers; it verifies the old access token's signature while ignoring expiry, but rejects one signed more than 7 days ago. The new claims come from the database. Refreshing as a blocked or deleted user ends the session.
- **CSRF** (`src/csrf-protection.ts`, applied in `src/install-middleware.ts`): bodies that are not `application/json` get 415. A request other than `GET`/`HEAD`/`OPTIONS` that carries a token cookie gets 403 unless it comes from the service's own origin or one in `CORS_ORIGIN` (`Sec-Fetch-Site` and `Origin`; a request with neither is not from a browser and passes). So never change state in a `GET` route.
- **Rate limiting** (`src/rate-limit`, applied with `@RateLimited()` to `/login`, `/signup` and `/refresh`): attempts are counted per client address (IPv6 per `/64`), and logins that end in 401 also per username + address and per username. A blocked request gets 429 with `Retry-After` before validation, hashing or any query, and one log line that names the limit. Failed logins are counted before the password is checked and taken back if the login does not fail, so parallel requests cannot pass a limit; a success clears the username + address counter only. Known and unknown usernames must keep getting identical answers. `normalizeUsername` gives all spellings that `utf8mb4_unicode_ci` treats as equal one counter; `test/username-key.e2e-spec.ts` compares it with the database, so change both if the collation of `user.username` changes.
- **Rate limit store** (`createRateLimitStore`): with `REDIS_URL` the counters are in Redis, checked and counted in one Lua script, so all instances share the limits and a restart does not reset them. Redis keys contain client addresses and SHA-256 hashes of usernames, and expire with their window. When Redis fails or takes longer than 500 ms, `FallbackRateLimitStore` counts in the memory of the instance and tries Redis again after 5 seconds: requests are still limited, but per instance until then. Without `REDIS_URL` (development, or a declared single instance) `MemoryRateLimitStore` keeps at most 50,000 keys per limit.
- **JWT payload**: `{ id, account, roles: string[], permissions: [{ r: <resource>, p: <privilege[]> }] }` (`JwtPayloadDto`). The signed token also carries `version`, `iss`, `aud`, `iat` and `exp`; `request.user` has only the four `JwtPayloadDto` fields; read it with `@JwtPayload()`.
- **Signup** runs one transaction: create `user` + a brand-new `account` + `password` + `refresh_token`, then an `Account Owner` role linked to the `permission` rows with `grantedToOwners` set (default false; Google signup does the same). Nothing seeds `permission`; set the flag only on permissions every new account owner may have. The optional `email` in `SignupRequest` is accepted but not persisted. `username` is limited to 191 characters of ASCII letters, digits, `.`, `_` and `-`, and must start and end with a letter or digit. This blocks lookalike names and keeps `@` reserved for Google accounts, whose username is their email address. Login does not apply this rule, so older accounts keep working.
- **Google SSO**: `OAuthStateStore` (`src/auth/strategies/oauth-state.store.ts`) binds the flow to the browser: the random `state` and the PKCE verifier sit in a 10-minute `__Host-oauth_state` cookie that the callback checks and clears before exchanging the code. `GoogleRedirectGuard` turns any callback failure into a redirect to `SSO_ERROR_PAGE_URL`. `sso()` rejects a profile whose email Google has not verified, logs in if a `single_sign_on` row matches `(origin, originId)` (a blocked or deleted user is rejected), otherwise creates user + account + verified primary `user_email` + `single_sign_on` row with the Google email as `username`, then redirects with cookies set.
- **Password hashing**: `AuthUtils` supports pbkdf2 / bcrypt / argon2, selected by `AuthOptions` (built by `createAuthOptions`; pbkdf2-sha512 with 210,000 iterations). Salt, iterations and `pepperVersion` (`1` = no pepper, `2` = `PASSWORD_PEPPER`) are stored per row, but the algorithm is not — verification uses whichever algorithm is configured now, so switching it invalidates existing hashes. A successful login re-hashes a row with fewer iterations or another pepper version. A failed login always costs at least one full hash, also for unknown usernames, so timing does not reveal which exist. Signup caps passwords at 128 characters and rejects common ones (a short built-in list in `src/decorators/common-passwords.ts`, not breach data) and ones containing the username; login does none of this. See `docs/username and password/readme.md`.

### Authorization

`JwtGuard` is applied per controller with `@UseGuards(JwtGuard)` (it is not a global guard). It honors `@Public()` and `@RequirePermissions({ resource, privilege })` from `src/auth/decorators`; every listed permission must be in the token's `{ r, p[] }` claims, otherwise the request gets 403.

- User routes are scoped to the caller's account: `UserRepository` filters on the JWT's `account`, so a user in another account answers 404. `GET /user/:id` needs no permission; `PUT` and `DELETE` require `user` `U` / `D`.
- `DELETE /user/:userId` is routed but answers 501 (not implemented). Name route parameters with word characters only (`:userId`, not `:user-id`): Express ends the name at the hyphen, so the route never matches.
- Email routes are scoped to the caller's account too. Adding an email and `PUT /user/:userId/password` work for the caller's own user only (403 otherwise): a verified address can reset the password, so adding one to another user would hand that user over.

### Email verification and password reset

- **Verification**: the link in the email (24 hours) opens `GET /user/:userId/email/:emailId/verify/:token`, a page that changes nothing; its button sends the `POST` that verifies. This keeps link scanners from verifying an address and state changes out of `GET`.
- **Unverified addresses prove nothing**, because anybody can add one: they get no reset link, and a Google signup removes an unverified row with its address.
- **Forgotten password**: `POST /user/password/forgot` always answers 200 and sends the email in the background, so neither the answer nor its timing tells whether the address is known.
- **Reset token** (1 hour): names the `user_email` row and the `password` row it replaces (`null` for a Google-only user). Every change creates a new `password` row, so the token works once; keep it that way. A password change ends all sessions of the user. A login that checked the old password meanwhile is refused: `startSession` locks the user row and looks for the `password` row again.
- **New passwords** follow the signup rules, including the one about the username.

### Data model (`prisma/schema.prisma`)

- Model names are lowercase snake_case (`user`, `user_email`, `refresh_token`, `single_sign_on`, `role_permission`, …), so Prisma types and delegates are too (`prisma.user_email`, `import { user } from '../generated/prisma/client'` — the client is generated into `src/generated/prisma`, not into `node_modules`).
- Every id is `BigInt`. JSON cannot serialize BigInt and JWT claims are numbers, so services convert with `Number(...)` on the way out and repositories with `BigInt(...)` on the way in.
- Tenancy/RBAC: `account` owns `user`s and `role`s; `user_role` joins users to roles; `role_permission` joins roles to global `permission` rows (`resource` + `privilege` enum `C|R|U|D`).
- `password_history` has no relation or autoincrement; rows are copied from `password` when it is replaced.
- After editing `schema.prisma`, commit a migration with it (`npm run db:migrate`). `npm run test:migrations` fails when the migrated database differs from the schema. The catch-up migration turned `user.email` into `username` plus a primary `user_email` row, so usernames of accounts that old may contain `@`.

## Conventions

- TypeScript is loose: `strictNullChecks` and `noImplicitAny` are off.
- Branches: `feature/<issue-number>-<short-description>` (CONTRIBUTING.md). The default branch is `main`, although CONTRIBUTING.md still says `master`.
