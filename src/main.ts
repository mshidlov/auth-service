import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';
import type { NestExpressApplication } from '@nestjs/platform-express';
import * as process from 'node:process';
import { setupApiDocs } from './api-docs';
import { createCorsOptions, parseAllowedOrigins } from './cors-options';
import { installMiddleware } from './install-middleware';
import { SingleLineLogger } from './logging/single-line.logger';
import { parseTrustProxy } from './trust-proxy';
import { createValidationPipe } from './validation-pipe';

async function bootstrap() {
  const corsOptions = createCorsOptions(
    process.env.CORS_ORIGIN,
    process.env.NODE_ENV,
  );
  const trustProxy = parseTrustProxy(process.env.TRUST_PROXY);
  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    logger: new SingleLineLogger(),
  });
  installMiddleware(
    app,
    trustProxy,
    corsOptions,
    parseAllowedOrigins(process.env.CORS_ORIGIN),
  );
  app.useGlobalPipes(createValidationPipe());
  app.enableShutdownHooks();
  app.setGlobalPrefix(process.env.GLOBAL_PREFIX);
  setupApiDocs(app, process.env.NODE_ENV);

  await app.listen(8080);
}
void bootstrap();
