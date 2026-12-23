import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';
import cookieParser from 'cookie-parser';
import { ValidationPipe } from '@nestjs/common';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import * as process from 'node:process';
import { createCorsOptions } from './cors-options';
import { SingleLineLogger } from './logging/single-line.logger';

async function bootstrap() {
  const corsOptions = createCorsOptions(
    process.env.CORS_ORIGIN,
    process.env.NODE_ENV,
  );
  const app = await NestFactory.create(AppModule, {
    logger: new SingleLineLogger(),
  });
  app.use(cookieParser());
  app.useGlobalPipes(new ValidationPipe());
  app.enableShutdownHooks();
  app.enableCors(corsOptions);
  app.setGlobalPrefix(process.env.GLOBAL_PREFIX);
  const config = new DocumentBuilder()
    .setTitle('Authentication Service')
    .setDescription('General Purpose Authentication Server')
    .setVersion('1.0')
    .build();

  const document = SwaggerModule.createDocument(app, config);
  SwaggerModule.setup('api', app, document);

  await app.listen(8080);
}
void bootstrap();
