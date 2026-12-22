import { Injectable, OnModuleInit } from '@nestjs/common';
import { PrismaMariaDb } from '@prisma/adapter-mariadb';
import { PrismaClient } from '../generated/prisma/client';
import * as process from 'node:process';
import { parseDatabaseUrl } from './database-url';

@Injectable()
export class PrismaService extends PrismaClient implements OnModuleInit {
  constructor() {
    const { config, masked } = parseDatabaseUrl(process.env.DATABASE_URL);
    console.log(`Connecting to ${masked}`);
    super({ adapter: new PrismaMariaDb(config) });
  }

  async onModuleInit() {
    await this.$connect();
    // The driver adapter connects lazily, so run a query to keep failing at boot when the DB is unreachable.
    await this.$queryRaw`SELECT 1`;
  }
}
