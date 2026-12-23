import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { PrismaMariaDb } from '@prisma/adapter-mariadb';
import { PrismaClient } from '../generated/prisma/client';
import * as process from 'node:process';
import { checkDatabaseTls } from './database-tls';
import { parseDatabaseUrl } from './database-url';

@Injectable()
export class PrismaService extends PrismaClient implements OnModuleInit {
  constructor() {
    const { config, masked } = parseDatabaseUrl(process.env.DATABASE_URL);
    const warning = checkDatabaseTls(
      config,
      process.env.NODE_ENV,
      process.env.DATABASE_ALLOW_INSECURE,
    );
    if (warning) {
      new Logger(PrismaService.name).warn(warning);
    }
    console.log(`Connecting to ${masked}`);
    super({ adapter: new PrismaMariaDb(config) });
  }

  async onModuleInit() {
    await this.$connect();
    // The driver adapter connects lazily, so run a query to keep failing at boot when the DB is unreachable.
    await this.$queryRaw`SELECT 1`;
  }
}
