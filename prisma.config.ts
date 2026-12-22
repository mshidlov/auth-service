import { defineConfig } from 'prisma/config';

// Prisma 7 no longer loads .env on its own; keep the previous CLI behaviour.
try {
  process.loadEnvFile();
} catch {
  // no .env file: rely on the real process environment
}

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: {
    path: 'prisma/migrations',
  },
  datasource: {
    // Only migrate / db commands need the URL; `prisma generate` works without it.
    url: process.env.DATABASE_URL ?? '',
  },
});
