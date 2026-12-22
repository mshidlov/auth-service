import { Injectable, OnModuleInit } from '@nestjs/common';
import { PrismaMariaDb } from '@prisma/adapter-mariadb';
import { PrismaClient } from '../generated/prisma/client';
import * as process from "node:process";

@Injectable()
export class PrismaService extends PrismaClient implements OnModuleInit {


  constructor() {
    const url = process.env.DATABASE_URL
    const password = url.split(":")[2].split("@")[0]
    const confidential = url.replace(password, "*****")
    console.log(`Connecting to ${confidential}`)
    // The raw password is passed to the driver as-is, so it needs no URI encoding.
    const { hostname, port, username, pathname, searchParams } = new URL(
      url.replace(`:${password}@`, ":@"),
    )
    const connectionLimit = Number(searchParams.get("connection_limit"))
    super({
      adapter: new PrismaMariaDb({
        host: hostname,
        port: port ? Number(port) : 3306,
        user: decodeURIComponent(username),
        password,
        database: decodeURIComponent(pathname.slice(1)),
        // MySQL 8 (caching_sha2_password) over a non-TLS connection needs this.
        allowPublicKeyRetrieval: true,
        ...(connectionLimit > 0 ? { connectionLimit } : {}),
      }),
    });
  }
  async onModuleInit() {
    await this.$connect();
    // The driver adapter connects lazily, so run a query to keep failing at boot when the DB is unreachable.
    await this.$queryRaw`SELECT 1`;
  }
}
