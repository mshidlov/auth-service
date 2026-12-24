import { Logger } from '@nestjs/common';
import type { INestApplication } from '@nestjs/common';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';

export const API_DOCS_PATH = 'api';

/**
 * Serves Swagger UI at /api and the specification at /api-json, except in
 * production: there they would describe every route to anybody who asks.
 */
export function setupApiDocs(
  app: INestApplication,
  nodeEnv: string | undefined,
): void {
  if (nodeEnv === 'production') {
    new Logger('ApiDocs').log(
      'NODE_ENV is production: the API documentation is not served',
    );
    return;
  }
  const config = new DocumentBuilder()
    .setTitle('Authentication Service')
    .setDescription('General Purpose Authentication Server')
    .setVersion('1.0')
    .build();
  const document = SwaggerModule.createDocument(app, config);
  SwaggerModule.setup(API_DOCS_PATH, app, document);
}
