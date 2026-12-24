// Applies prisma/migrations to a real MySQL server. DATABASE_URL must point to a
// server on which its user may create databases. Each test works in a database of
// its own and drops it afterwards; the database named in the URL is not touched.
// Unlike the app, the Prisma CLI and this file percent-decode the password in the URL.
const assert = require('node:assert/strict');
const { execFile } = require('node:child_process');
const { createHash, randomBytes } = require('node:crypto');
const { mkdtempSync, rmSync, writeFileSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join, resolve } = require('node:path');
const { after, before, describe, test } = require('node:test');
const { promisify } = require('node:util');
const { PrismaMariaDb } = require('@prisma/adapter-mariadb');

const ROOT = resolve(__dirname, '../..');
const PRISMA_CLI = join(ROOT, 'node_modules/prisma/build/index.js');
const TEST_TIMEOUT = 120_000;

// What the database looked like before the catch-up migration
const LEGACY_MIGRATIONS = [
  '20240417140750_init',
  '20240417151209_add_single_sign_on_table',
];

const LEGACY_ROWS = `
INSERT INTO account (id, updatedAt) VALUES (1, '2024-04-18 10:00:00.000');
INSERT INTO user (id, email, isVerified, isDeleted, accountId, createdAt, updatedAt) VALUES
  (7, 'verified@example.com', true, false, 1, '2024-04-18 10:00:00.000', '2024-04-19 10:00:00.000'),
  (8, 'unverified@example.com', false, true, 1, '2024-04-20 10:00:00.000', '2024-04-21 10:00:00.000');
INSERT INTO password_history (id, userId, salt, saltIterations, password, updatedAt) VALUES
  (3, 7, 'salt', 1234, 'hash', '2024-04-18 10:00:00.000');
INSERT INTO permission (id, name, resource, privilege, updatedAt) VALUES
  (1, 'Read users', 'user', 'R', '2024-04-18 10:00:00.000');
INSERT INTO refresh_token (id, userId, token, updatedAt) VALUES
  (4, 7, 'token-of-7', '2024-04-18 10:00:00.000'),
  (5, 8, 'token-of-8', '2024-04-18 10:00:00.000');
`;

const databaseUrl = process.env.DATABASE_URL;
assert.ok(databaseUrl, 'DATABASE_URL must be set');

function prisma(database, ...args) {
  const url = new URL(databaseUrl);
  url.pathname = `/${database}`;
  return promisify(execFile)(process.execPath, [PRISMA_CLI, ...args], {
    cwd: ROOT,
    env: { ...process.env, DATABASE_URL: url.href },
  });
}

/** Rejects with the differences when the database does not match schema.prisma. */
function assertMatchesSchema(database) {
  return prisma(
    database,
    'migrate',
    'diff',
    '--from-config-datasource',
    '--to-schema=prisma/schema.prisma',
    '--exit-code',
  );
}

describe('prisma/migrations', () => {
  const databases = [];
  let server;
  let scratchDir;

  async function createDatabase() {
    const name = `auth_migrations_test_${randomBytes(6).toString('hex')}`;
    await server.executeRaw({
      sql: `CREATE DATABASE ${name}`,
      args: [],
      argTypes: [],
    });
    databases.push(name);
    return name;
  }

  /** Returns each row as an array of strings, so BIGINT and BOOLEAN compare simply. */
  async function select(sql) {
    const { rows } = await server.queryRaw({ sql, args: [], argTypes: [] });
    return rows.map((row) => row.map(String));
  }

  before(async () => {
    scratchDir = mkdtempSync(join(tmpdir(), 'auth-migrations-'));
    const url = new URL(databaseUrl);
    server = await new PrismaMariaDb({
      host: url.hostname,
      port: Number(url.port || 3306),
      user: decodeURIComponent(url.username),
      password: decodeURIComponent(url.password),
      allowPublicKeyRetrieval: true,
    }).connect();
  });

  after(async () => {
    rmSync(scratchDir, { recursive: true, force: true });
    try {
      // allSettled: one failed drop must not leave the other databases behind
      const drops = await Promise.allSettled(
        databases.map((name) =>
          server.executeRaw({
            sql: `DROP DATABASE ${name}`,
            args: [],
            argTypes: [],
          }),
        ),
      );
      const failed = drops.filter(({ status }) => status === 'rejected');
      assert.deepEqual(failed, []);
    } finally {
      await server?.dispose();
    }
  });

  test(
    'build the database that schema.prisma describes',
    { timeout: TEST_TIMEOUT },
    async () => {
      const database = await createDatabase();
      await prisma(database, 'migrate', 'deploy');
      await assertMatchesSchema(database);
    },
  );

  test(
    'keep the rows of a database that still has user.email',
    { timeout: TEST_TIMEOUT },
    async () => {
      const database = await createDatabase();
      for (const name of LEGACY_MIGRATIONS) {
        const file = `prisma/migrations/${name}/migration.sql`;
        await prisma(database, 'db', 'execute', '--file', file);
      }
      const rowsFile = join(scratchDir, 'legacy-rows.sql');
      writeFileSync(rowsFile, LEGACY_ROWS);
      await prisma(database, 'db', 'execute', '--file', rowsFile);
      for (const name of LEGACY_MIGRATIONS) {
        await prisma(database, 'migrate', 'resolve', '--applied', name);
      }

      await prisma(database, 'migrate', 'deploy');

      await assertMatchesSchema(database);
      assert.deepEqual(
        await select(`SELECT id, username FROM ${database}.user ORDER BY id`),
        [
          ['7', 'verified@example.com'],
          ['8', 'unverified@example.com'],
        ],
      );
      assert.deepEqual(
        await select(
          `SELECT e.userId, e.email, e.isVerified, e.isPrimary,
                  e.createdAt = u.createdAt, e.updatedAt = u.updatedAt
           FROM ${database}.user_email e JOIN ${database}.user u ON u.id = e.userId
           ORDER BY e.userId`,
        ),
        [
          ['7', 'verified@example.com', '1', '1', '1', '1'],
          ['8', 'unverified@example.com', '0', '1', '1', '1'],
        ],
      );
      assert.deepEqual(
        await select(
          `SELECT id, userId, salt, iterations, password, pepperVersion
           FROM ${database}.password_history`,
        ),
        [['3', '7', 'salt', '1234', 'hash', '1']],
      );

      // Signed-in users stay signed in, for as long as a new session lasts
      const sha256 = (token) =>
        createHash('sha256').update(token).digest('hex');
      assert.deepEqual(
        await select(
          `SELECT s.userId, t.id, t.tokenHash, t.usedAt, t.expiresAt = s.expiresAt,
                  ABS(TIMESTAMPDIFF(MINUTE, UTC_TIMESTAMP(3) + INTERVAL 7 DAY, t.expiresAt)) < 10
           FROM ${database}.refresh_token t
           JOIN ${database}.refresh_session s ON s.id = t.sessionId
           ORDER BY t.id`,
        ),
        [
          ['7', '4', sha256('token-of-7'), 'null', '1', '1'],
          ['8', '5', sha256('token-of-8'), 'null', '1', '1'],
        ],
      );

      // Owners keep the permissions that existed before the migration, later ones are opt-in
      await server.executeRaw({
        sql: `INSERT INTO ${database}.permission (id, name, resource, privilege, updatedAt)
              VALUES (2, 'Delete admins', 'admin', 'D', '2026-12-24 10:00:00.000')`,
        args: [],
        argTypes: [],
      });
      assert.deepEqual(
        await select(
          `SELECT id, grantedToOwners FROM ${database}.permission ORDER BY id`,
        ),
        [
          ['1', '1'],
          ['2', '0'],
        ],
      );
    },
  );
});
