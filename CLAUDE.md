# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

General-purpose authentication server: NestJS 10 REST API, Prisma 5 on MySQL, Passport (JWT + Google OAuth2). Node 20 (CI uses 20.x).

## Commands

```bash
npm ci
npm run db:generate          # prisma generate — rerun after editing prisma/schema.prisma
npm run db:migrate           # prisma migrate dev (needs a reachable MySQL in DATABASE_URL)
npm run build                # nest build -> dist/
npm run start:dev            # watch mode; listens on fixed port 8080
npm run lint                 # eslint --fix  (REWRITES files)
npm run format               # prettier --write (REWRITES files)
npm test                     # jest, rootDir=src, matches *.spec.ts
npx jest src/path/to/file.spec.ts -t "test name" --reporters=default   # single test
npm run test:e2e             # jest --config test/jest-e2e.json
```

State of these commands as of writing (verified):

- **Build** passes.
- **Unit tests**: there are no `*.spec.ts` files, so `npm test` exits 1 ("No tests found"). `@automock/jest` is the installed mocking helper. The jest config uses `jest-html-reporters` with `openReport: true`, which opens a browser after every run — pass `--reporters=default` locally. The `html-report/` output is what CI publishes to GitHub Pages.
- **E2E**: `test/app.e2e-spec.ts` is untouched Nest boilerplate (expects `GET /` → `Hello World!`, a route that doesn't exist) and boots the full `AppModule`, so it needs all env vars and a database.
- **Lint/format**: most of `src/` is not Prettier-formatted (4-space indent, double quotes vs. the configured `singleQuote` + `trailingComma: all`). `npm run lint` / `npm run format` will rewrite ~55 files. To keep diffs focused, check without writing (`npx eslint "{src,test}/**/*.ts"`, `npx prettier --check <files>`) and format only files you touch. On a Windows checkout with `core.autocrlf=true`, Prettier additionally flags every line for CRLF.
- **Docker**: `Dockerfile` does `COPY /resorces ./resorces`, but no such directory exists in the repo, so `docker build` fails until that is resolved.

CI (`.github/workflows/code-validation.yaml`, on PRs): `npm ci` → build → test → lint → format.

## Runtime configuration

There is no `ConfigModule.forRoot()` and no dotenv: the app does **not** load `.env`. Variables must be in the real process environment (`ConfigService.get` falls back to `process.env`; `JwtModule.register` and `JwtStrategy` read `process.env` directly at import time). The Prisma CLI does read `.env` on its own.

| Variable | Used by | Notes |
| --- | --- | --- |
| `DATABASE_URL` | `PrismaService` | Must look like `mysql://user:password@host:port/db`. The constructor splits on `:` to extract the password and URI-encodes it, so supply the raw password; boot crashes if unset. |
| `JWT_SECRET`, `JWT_EXPIRES_IN` | `AuthenticationConf`, `TokenService`, `JwtStrategy` | Boot crashes if `JWT_SECRET` is unset (`hideSecretKey`). |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_REDIRECT_URL` | `GoogleStrategy` | Required at boot even if Google login is unused. |
| `SSO_LOGIN_SUCCESS_REDIRECT_URL`, `SSO_ERROR_PAGE_URL` | Google redirect handler | |
| `CORS_ORIGIN` | `main.ts` | Comma-separated list; defaults to `*`. |
| `GLOBAL_PREFIX` | `main.ts` | Optional prefix for all routes. Swagger UI is served at `/api`. |
| `EMAIL_USER`, `EMAIL_PASS`, `VERIFICATION_HOST`, `MAX_ASSOCIATED_EMAILS`, `PASSWORD_RESET_PAGE_URL`, `SENDGRID_*` | `src/email`, `src/password`, `src/notifications` | Only matter once those features are wired in (see below). |

## Architecture

### What is actually wired

`AppModule` imports `GlobalConfigurationsModule` (global; exports `AuthenticationConf`), `DataAccessModule` (global; exports `PrismaService`), `AuthenticationModule`, and `UserModule`, and registers `JwtStrategy`, `GoogleStrategy`, and `JwtGuard`.

`src/email`, `src/password`, and `src/notifications` contain controllers/services/repositories but have **no module and are not imported anywhere** — they compile, but their routes are not served (the Postman collection in `postman/` lists them anyway). `src/data-access/user.repository.ts` is an unused older duplicate of `src/auth/authentication.repository.ts`. `src/gaurds/` and `src/test.js` are empty.

### Feature layout

Each feature directory follows `*.controller.ts` → `*.service.ts` → `*.repository.ts`, with `entities/` holding request/response DTOs (class-validator + `@nestjs/swagger` decorators) and `*.conf.ts` / `*.config.ts` wrapping `ConfigService`. Repositories are the only layer that talks to Prisma. Controllers log attempt/success/failure around each service call and rethrow.

`PrismaService` is provided globally by `DataAccessModule`, but `AuthenticationModule` and `UserModule` also list it in their own `providers`, creating extra client instances. `AuthOptions` is likewise provided as an identical literal in both `AppModule` and `AuthenticationModule` — change both.

### Authentication flow (`src/auth`)

- Routes (controller has no path prefix): `POST /login`, `POST /signup`, `GET /logout/:userId`, `GET /refresh`, `GET /google/login`, `GET /google/signup`, `GET /google/redirect`.
- **Tokens**: the access token is a JWT signed by `TokenService`, which wraps the raw `jsonwebtoken` package (a transitive dependency via `@nestjs/jwt`, not listed in `package.json`) rather than Nest's `JwtService`. The refresh token is an opaque random hex string, one row per user (`refresh_token.userId` is unique), and is not rotated on refresh. Both are returned in the body and set as `httpOnly; secure` cookies named `access_token` and `refresh_token`.
- **Reading tokens**: `JwtStrategy` takes the JWT from the `access_token` cookie first, then `Authorization: Bearer`. `/refresh` accepts either the cookie pair or `Authorization` + `x-refresh-token` headers; it verifies the old access token's signature while ignoring expiry and re-signs the same claims (there is a TODO in the code to reload them from the DB instead).
- **JWT payload**: `{ id, account, roles: string[], permissions: [{ r: <resource>, p: <privilege[]> }] }` (`JwtPayloadDto`). `request.user` has this shape; read it with `@JwtPayload()`.
- **Signup** runs one transaction: create `user` + a brand-new `account` + `password` + `refresh_token`, then an `Account Owner` role linked to every row currently in the `permission` table. Nothing seeds `permission`. The optional `email` in `SignupRequest` is accepted but not persisted.
- **Google SSO**: `sso()` logs in if a `single_sign_on` row matches `(origin, originId)`, otherwise creates user + account + verified primary `user_email` + `single_sign_on` row with the Google email as `username`, then redirects with cookies set.
- **Password hashing**: `AuthUtils` supports pbkdf2 / bcrypt / argon2, selected by `AuthOptions` (currently pbkdf2-sha512 with `iterations: 1` and an empty pepper). Salt and iterations are stored per row, but the algorithm is not — verification uses whichever algorithm is configured now, so switching it invalidates existing hashes. See `docs/username and password/readme.md`.

### Authorization

`JwtGuard` is applied per controller with `@UseGuards(JwtGuard)` (it is not a global guard). It honors `@Public()` and `@RequirePermissions(...)` from `src/auth/decorators`. Things that look like they enforce permissions but currently do not:

- `@Permissions([{ resource, action }])` from `src/decorators` (used on user/email/password controllers) writes metadata under the key `permissions`, which nothing reads.
- `JwtGuard.canActivatePermissions` compares `permission.resource` / `permission.privilege`, but the token carries `{ r, p[] }`, so a handler marked `@RequirePermissions` would always be denied.
- `AuthenticationService.convertToPrivilegeEnum` indexes `PrivilegeEnum` (keys `CREATE`/`READ`/…) with the DB value (`C`/`R`/…), yielding `undefined` entries in `p`.
- User routes do not compare the `:id` path parameter with the caller's `id` or `account` from the JWT.

### Data model (`prisma/schema.prisma`)

- Model names are lowercase snake_case (`user`, `user_email`, `refresh_token`, `single_sign_on`, `role_permission`, …), so Prisma types and delegates are too (`prisma.user_email`, `import { user } from '@prisma/client'`).
- Every id is `BigInt`. JSON cannot serialize BigInt and JWT claims are numbers, so services convert with `Number(...)` on the way out and repositories with `BigInt(...)` on the way in.
- Tenancy/RBAC: `account` owns `user`s and `role`s; `user_role` joins users to roles; `role_permission` joins roles to global `permission` rows (`resource` + `privilege` enum `C|R|U|D`).
- `password_history` has no relation or autoincrement; rows are copied from `password` when it is replaced.
- **The migrations are behind the schema**: `prisma/migrations` still creates `user.email` and has no `username` column or `user_email` table. `npm run db:migrate` will generate a catch-up migration.

## Conventions

- TypeScript is loose: `strictNullChecks` and `noImplicitAny` are off.
- Branches: `feature/<issue-number>-<short-description>` (CONTRIBUTING.md). The default branch is `main`, although CONTRIBUTING.md still says `master`.
