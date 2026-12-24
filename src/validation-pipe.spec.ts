import { Body, Controller, Get, INestApplication, Post } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { IsOptional, IsString } from 'class-validator';
import request from 'supertest';
import type { App } from 'supertest/types';
import { IntParam } from './decorators';
import { createValidationPipe } from './validation-pipe';

class ProbeDto {
  @IsString()
  name: string;

  @IsString()
  @IsOptional()
  note?: string;
}

@Controller('probe')
class ProbeController {
  @Post()
  accept(@Body() body: ProbeDto) {
    return body;
  }

  @Get(':id')
  read(@IntParam('id') id: number) {
    return { id };
  }
}

describe('createValidationPipe', () => {
  let app: INestApplication<App>;

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      controllers: [ProbeController],
    }).compile();
    app = module.createNestApplication({ logger: false });
    app.useGlobalPipes(createValidationPipe());
    await app.init();
  });

  afterAll(() => app?.close());

  const post = (body: object) =>
    request(app.getHttpServer()).post('/probe').send(body);

  it('hands a body of declared properties to the handler', async () => {
    const response = await post({ name: 'a', note: 'b' }).expect(201);

    expect(response.body).toEqual({ name: 'a', note: 'b' });
  });

  it('answers 400 to a property that the DTO does not declare', async () => {
    const response = await post({ name: 'a', isAdmin: true }).expect(400);

    expect(response.body).toMatchObject({
      message: ['property isAdmin should not exist'],
    });
  });

  it('answers 400 to a declared property that is invalid', async () => {
    await post({ name: 1 }).expect(400);
    await post({}).expect(400);
  });

  it('leaves an integer route parameter to ParseIntPipe', async () => {
    const response = await request(app.getHttpServer())
      .get('/probe/16')
      .expect(200);

    expect(response.body).toEqual({ id: 16 });
  });

  // Number() reads each of these as an integer
  it.each(['0x10', '1e3', '16.0', '%2016'])(
    'answers 400 to the route parameter %p',
    async (id) => {
      await request(app.getHttpServer()).get(`/probe/${id}`).expect(400);
    },
  );
});
