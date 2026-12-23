const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { after, before, describe, it } = require('node:test');
const { ESLint } = require('eslint');
const conventions = require('./config');

// Lints a small project with the real configuration. It lives inside the
// repository so that its imports resolve to the installed packages.
const root = path.join(__dirname, '.fixture');

const controller = (
  body,
  { guard = '@UseGuards(JwtGuard)', extra = '' } = {},
) => `
import { Body, Controller, Delete, Get, Logger, Param, Post, Put, UseGuards } from '@nestjs/common';
import { CatDto, UpdateCatDto, BareDto } from '../cat/entities';
import { CatService } from '../cat/cat.service';
declare const JwtGuard: any, JwtPayload: any, IntParam: any, Public: any, RequirePermissions: any;
type Jwt = { id: number; account: number };
${extra}
${guard}
@Controller('cat')
export class XController {
  private readonly logger = new Logger(XController.name);
  constructor(private readonly catService: CatService) {}
  ${body}
}`;

const safe = (call) => `{
    try {
      this.logger.log('attempt');
      const result = await ${call};
      this.logger.log('done');
      return result;
    } catch (error) {
      this.logger.error('failed');
      throw error;
    }
  }`;
const getCat = safe('this.catService.getCat(id, jwt.account)');
const GET = `@Get(':id')
  async get(@JwtPayload() jwt: Jwt, @IntParam('id') id: number): Promise<CatDto> ${getCat}`;

const service = (body, head = '') => `
import { ConflictException, Injectable, NotFoundException, UnauthorizedException, Logger } from '@nestjs/common';
import { user } from '../generated/prisma/client';
${head}
@Injectable()
export class XService {
  private readonly logger = new Logger(XService.name);
  ${body}
}`;

const repository = (body, head = '') => `
import { PrismaService } from '../data-access';
${head}
export class XRepository {
  constructor(private readonly prisma: PrismaService) {}
  ${body}
}`;

const base = {
  'tsconfig.json': JSON.stringify({
    compilerOptions: {
      module: 'commonjs',
      target: 'ES2021',
      experimentalDecorators: true,
      skipLibCheck: true,
      ignoreDeprecations: '6.0',
      types: ['node', 'jest'],
    },
  }),
  'src/app.module.ts': `
import { Module } from '@nestjs/common';
import { CatModule } from './cat/cat.module';
@Module({ imports: [CatModule] })
export class AppModule {}`,
  'src/generated/prisma/client.ts': `
export type user = { id: bigint; firstName: string };
export class PrismaClient { user: any; cat: any; $transaction: any }
export const Prisma = {};`,
  'src/data-access/index.ts': `export * from './prisma.service';`,
  'src/data-access/prisma.service.ts': `
import { PrismaClient } from '../generated/prisma/client';
export class PrismaService extends PrismaClient {}`,
  'src/cat/cat.module.ts': `
import { Module } from '@nestjs/common';
import { CatController } from './cat.controller';
@Module({ controllers: [CatController] })
export class CatModule {}`,
  'src/cat/cat.controller.ts': controller(
    `${GET}

  @Put(':id')
  @RequirePermissions({ resource: 'cat', privilege: 'U' })
  async update(
    @JwtPayload() jwt: Jwt,
    @IntParam('id') id: number,
    @Body() _dto: UpdateCatDto,
  ): Promise<CatDto> ${getCat}

  // Shown on the landing page.
  @Public()
  @Get()
  async list(): Promise<CatDto[]> ${safe('this.catService.list()')}

  @Delete(':id')
  @RequirePermissions({ resource: 'cat', privilege: 'D' })
  async remove(@IntParam('id') _id: number): Promise<void> {
    throw new Error('later');
  }`,
  )
    .replaceAll('XController', 'CatController')
    .replaceAll('../cat/', './')
    .replace(', BareDto', '')
    .replace('Param, Post, ', ''),
  'src/cat/cat.service.ts': `
import { ConflictException, Injectable, Logger } from '@nestjs/common';
import { CatRepository } from './cat.repository';
import { CatDto } from './entities';
@Injectable()
export class CatService {
  private readonly logger = new Logger(CatService.name);
  constructor(private readonly catRepository: CatRepository) {}
  async getCat(id: number, accountId: number): Promise<CatDto> {
    const row = await this.catRepository.getCat(id, accountId);
    if (!row) throw new ConflictException('Cat already exists');
    this.logger.log(\`Cat \${id} with emailId \${row.id}, \${mask(row.firstName)}\`);
    return { id: Number(row.id), name: row.firstName };
  }
  async list(): Promise<CatDto[]> {
    return [];
  }
}
const mask = (_secret: string) => '***';`,
  'src/cat/cat.repository.ts': `
import { PrismaService } from '../data-access';
import { user } from '../generated/prisma/client';
export class CatRepository {
  constructor(private readonly prisma: PrismaService) {}
  async getCat(id: number, accountId: number): Promise<user> {
    return this.prisma.user.findUnique({
      where: { id: BigInt(id), accountId: BigInt(accountId), isDeleted: false },
    });
  }
  async move(id: bigint): Promise<void> {
    await this.prisma.$transaction(async (connection) => {
      await connection.cat.delete({ where: { id } });
      await connection.cat.create({ data: { id } });
    });
  }
}`,
  'src/cat/cat.spec.ts': `
import { CatController } from './cat.controller';
import { CatRepository } from './cat.repository';
import { CatService } from './cat.service';
it('answers', () => expect([CatController, CatRepository, CatService]).toBeDefined());`,
  'src/cat/entities/index.ts': `
export * from './bare.dto';
export * from './cat.dto';
export * from './update-cat.dto';`,
  'src/cat/entities/cat.dto.ts': `
import { ApiProperty } from '@nestjs/swagger';
import { IsNumber, IsString } from 'class-validator';
export class CatDto {
  @ApiProperty({ type: Number, example: 1 })
  @IsNumber()
  id: number;
  @ApiProperty({ type: String, example: 'Tom' })
  @IsString()
  name: string;
}`,
  'src/cat/entities/update-cat.dto.ts': `
import { OmitType } from '@nestjs/swagger';
import { CatDto } from './cat.dto';
export class UpdateCatDto extends OmitType(CatDto, ['id'] as const) {}`,
  'src/cat/entities/bare.dto.ts': `
export class BareDto {
  name: string;
}`,
  'prisma/good.prisma':
    'model user_role {\n  userId BigInt\n}\nenum kind {\n  A_B\n}\n',
};

/** [rule, file, code, expected part of the message] */
const LOCAL = 'local/';
const SYNTAX = 'no-restricted-syntax';
const IMPORTS = '@typescript-eslint/no-restricted-imports';
const NAMING = '@typescript-eslint/naming-convention';
const violations = [
  ['no-console', 'a1/x.util.ts', `console.log('x');`],
  [
    '@typescript-eslint/no-floating-promises',
    'a2/x.util.ts',
    `const f = async () => 1; f();`,
  ],
  [
    '@typescript-eslint/no-misused-promises',
    'a3/x.util.ts',
    `export const f = () => [1].some(async () => false);`,
  ],
  [
    '@typescript-eslint/no-unused-vars',
    'a4/x.util.ts',
    `export const f = (a: number, b: number) => b;`,
  ],
  [
    '@typescript-eslint/prefer-readonly',
    'a5/x.util.ts',
    `export class X { constructor(private a: number) {} get() { return this.a; } }`,
  ],
  [NAMING, 'a6/x.util.ts', `export class X { some_name: string; }`],
  [NAMING, 'a7/x.util.ts', `export type lower = string;`],
  [SYNTAX, 'b1/x.util.ts', `export const x = process.env.X;`, 'config.ts'],
  [
    SYNTAX,
    'b2/x.service.ts',
    service(`f() { throw new Error('x'); }`),
    'Nest exception',
  ],
  [
    SYNTAX,
    'b3/x.service.ts',
    service(`f() { throw new UnauthorizedException('Name is taken'); }`),
    '409',
  ],
  [
    SYNTAX,
    'b4/x.service.ts',
    service(
      'f(a: string) { throw new UnauthorizedException(`${a} already exists`); }',
    ),
    '409',
  ],
  [
    SYNTAX,
    'b5/x.service.ts',
    service(`f(e: any) { return e.code === 'P2002'; }`),
    'named exceptions',
  ],
  [
    SYNTAX,
    'b6/x.module.ts',
    `import { Module } from '@nestjs/common'; import { PrismaService } from '../data-access'; @Module({ providers: [PrismaService] }) export class XModule {}`,
    'globally',
  ],
  [
    SYNTAX,
    'b7/x.controller.ts',
    controller(`f(req: any): number { return req.user; }`),
    '@JwtPayload()',
  ],
  [SYNTAX, 'b8/x.spec.ts', `it('should work', () => undefined);`, 'behaviour'],
  [SYNTAX, 'b9/x.spec.ts', `it.only('works', () => undefined);`, '.only'],
  [
    IMPORTS,
    'c1/x.util.ts',
    `import { CatDto } from 'src/cat/entities'; export type X = CatDto;`,
    'relative',
  ],
  [
    IMPORTS,
    'c2/x.service.ts',
    service(
      `f(p: PrismaService) { return p; }`,
      `import { PrismaService } from '../data-access';`,
    ),
    'Only repositories',
  ],
  [
    IMPORTS,
    'c3/x.service.ts',
    service(
      `f() { return Prisma; }`,
      `import { Prisma } from '../generated/prisma/client';`,
    ),
    'Only repositories',
  ],
  [
    IMPORTS,
    'c4/x.controller.ts',
    controller('', { extra: `import '../cat/cat.repository';` }),
    'service instead',
  ],
  [
    IMPORTS,
    'c5/x.service.ts',
    service(
      `f(r: Request) { return r; }`,
      `import { Request } from 'express';`,
    ),
    'HTTP',
  ],
  [
    IMPORTS,
    'c6/x.repository.ts',
    repository(
      `f() { throw new NotFoundException(); }`,
      `import { NotFoundException } from '@nestjs/common';`,
    ),
    'named exception',
  ],
  [
    IMPORTS,
    'c7/x.repository.ts',
    repository('', `import '../cat/cat.service';`),
    'do not know',
  ],
  [
    '@typescript-eslint/explicit-function-return-type',
    'd1/x.controller.ts',
    controller(`f() { return 1; }`),
  ],
  [
    `${LOCAL}handler-logging`,
    'd2/x.controller.ts',
    controller(
      `@Get() async f(): Promise<CatDto[]> { return this.catService.list(); }`,
    ),
    'try/catch',
  ],
  [
    `${LOCAL}handler-logging`,
    'd3/x.controller.ts',
    controller(GET.replace('throw error;', '')),
    'rethrow',
  ],
  [
    `${LOCAL}handler-logging`,
    'd4/x.controller.ts',
    controller(
      GET.replace(
        `this.logger.log('attempt');`,
        'await this.catService.list();',
      ),
    ),
    'one service method',
  ],
  [
    `${LOCAL}route-params`,
    'd5/x.controller.ts',
    controller(GET.replace(':id', ':cat-id')),
    'camelCase',
  ],
  [
    `${LOCAL}route-params`,
    'd6/x.controller.ts',
    controller(GET.replace(`IntParam('id')`, `IntParam('catId')`)),
    'no parameter',
  ],
  [
    `${LOCAL}route-params`,
    'd7/x.controller.ts',
    controller(GET.replace('@IntParam', '@Param')),
    '@IntParam',
  ],
  [
    `${LOCAL}guarded-routes`,
    'd8/x.controller.ts',
    controller(GET, { guard: '' }),
    '@UseGuards',
  ],
  [
    `${LOCAL}guarded-routes`,
    'd9/x.controller.ts',
    controller(`@Public() ${GET}`),
    'comment',
  ],
  [
    `${LOCAL}guarded-routes`,
    'd10/x.controller.ts',
    controller(GET.replace('@Get', '@Post')),
    '@RequirePermissions',
  ],
  [
    `${LOCAL}account-scope`,
    'd11/x.controller.ts',
    controller(GET.replace('jwt.account', 'jwt.id')),
  ],
  [
    `${LOCAL}dto-contract`,
    'd12/x.controller.ts',
    controller(
      GET.replace(
        `@JwtPayload() jwt: Jwt`,
        `@JwtPayload() jwt: Jwt, @Body() _dto: BareDto`,
      ),
    ),
    'class-validator',
  ],
  [
    `${LOCAL}dto-contract`,
    'd13/x.controller.ts',
    controller(
      GET.replace(
        `@JwtPayload() jwt: Jwt`,
        `@JwtPayload() jwt: Jwt, @Body() _dto: any`,
      ),
    ),
    'DTO class',
  ],
  [
    `${LOCAL}dto-contract`,
    'd14/x.controller.ts',
    controller(GET.replace('Promise<CatDto>', 'Promise<BareDto>')),
    '@ApiProperty',
  ],
  [
    `${LOCAL}no-sensitive-log`,
    'e1/x.service.ts',
    service('f(email: string) { this.logger.log(`Sent to ${email}`); }'),
  ],
  [
    `${LOCAL}no-sensitive-log`,
    'e2/x.service.ts',
    service('f(a: any) { this.logger.error("x", a.accessToken); }'),
  ],
  [
    `${LOCAL}no-duplicate-mapper`,
    'e3/x.service.ts',
    service(
      `f() { return { a: 1, b: 2, c: 3, d: 4, e: 5 }; } g() { return { e: 1, b: 2, c: 3, d: 4, a: 5 }; }`,
    ),
  ],
  [
    `${LOCAL}no-prisma-row`,
    'e4/x.service.ts',
    service(`async f(row: user) { return { row }; }`),
  ],
  [
    `${LOCAL}id-conversion`,
    'e5/x.service.ts',
    service(`f(row: user) { return JSON.stringify({ id: row.id }); }`),
    'Number(',
  ],
  [
    `${LOCAL}id-conversion`,
    'f1/x.repository.ts',
    repository(
      `f(id: number) { return this.prisma.cat.delete({ where: { id } }); }`,
    ),
    'BigInt(',
  ],
  [
    `${LOCAL}transaction-client`,
    'f2/x.repository.ts',
    repository(
      `f() { return this.prisma.$transaction(async () => this.prisma.cat.count()); }`,
    ),
  ],
  [
    `${LOCAL}atomic-writes`,
    'f3/x.repository.ts',
    repository(
      `async f() { await this.prisma.cat.create({}); await this.prisma.cat.delete({}); }`,
    ),
  ],
  [
    `${LOCAL}user-soft-delete`,
    'f4/x.repository.ts',
    repository(
      `f(name: string) { return this.prisma.user.findFirst({ where: { name } }); }`,
    ),
  ],
  [`${LOCAL}file-naming`, 'g1/x.conf.ts', `export const x = 1;`, 'roles'],
  [
    `${LOCAL}file-naming`,
    'g2/someThing.ts',
    `export const x = 1;`,
    'kebab-case',
  ],
  [`${LOCAL}file-naming`, 'g3/x.dto.ts', `export class XDto {}`, 'entities/'],
  [
    `${LOCAL}file-naming`,
    'g4/x.util.ts',
    `export class XService {}`,
    'service.ts',
  ],
  [
    `${LOCAL}import-via-index`,
    'g5/x.util.ts',
    `export { CatDto } from '../cat/entities/cat.dto';`,
  ],
  [`${LOCAL}entity-exported`, 'g6/entities/x.dto.ts', `export class XDto {}`],
  [
    'max-classes-per-file',
    'g7/entities/x.dto.ts',
    `export class ADto {} export class BDto {}`,
  ],
  [
    `${LOCAL}derive-dto`,
    'g8/entities/update-x.dto.ts',
    `export class UpdateXDto { a: string; }`,
  ],
  [`${LOCAL}wired-to-app`, 'g9/x.controller.ts', controller('')],
  [`${LOCAL}has-spec`, 'g10/x.service.ts', service('')],
  [
    `${LOCAL}prisma-naming`,
    '../prisma/model.prisma',
    'model UserRole {\n  id BigInt\n}\n',
    'snake_case',
  ],
  [
    `${LOCAL}prisma-naming`,
    '../prisma/field.prisma',
    'model user {\n  user_id BigInt\n}\n',
    'camelCase',
  ],
];

const results = new Map();
const messagesOf = (file) => results.get(path.join(root, file)) ?? [];

before(async () => {
  fs.rmSync(root, { recursive: true, force: true });
  const files = {
    ...base,
    'src/g8/entities/x.dto.ts': 'export class XDto {}',
    ...Object.fromEntries(
      violations.map(([, file, code]) => [path.join('src', file), code]),
    ),
  };
  for (const [file, code] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    fs.writeFileSync(path.join(root, file), code);
  }
  const eslint = new ESLint({
    cwd: root,
    overrideConfigFile: true,
    baseConfig: conventions(root),
  });
  for (const { filePath, messages } of await eslint.lintFiles([
    'src/**/*.ts',
    'prisma/*.prisma',
  ])) {
    results.set(filePath, messages);
  }
});

after(() => fs.rmSync(root, { recursive: true, force: true }));

describe('lint conventions', () => {
  for (const [rule, file, , message = ''] of violations) {
    it(`${rule} reports ${file} ${message}`, () => {
      const messages = messagesOf(path.join('src', file));
      assert.ok(
        messages.some(
          (it) => it.ruleId === rule && it.message.includes(message),
        ),
        JSON.stringify(messages.map((it) => [it.ruleId, it.message])),
      );
    });
  }

  it('covers every local rule', () => {
    const tested = new Set(violations.map(([rule]) => rule));
    const rules = ['syntax', 'project', 'typed'].flatMap((it) =>
      Object.keys(require(`./${it}-rules`)),
    );
    assert.deepEqual(
      rules.filter((it) => !tested.has(LOCAL + it)),
      [],
    );
  });

  it('accepts a feature that follows the conventions', () => {
    const files = Object.keys(base).filter((it) =>
      /cat|app\.module|good\.prisma/.test(it),
    );
    for (const file of files) {
      assert.ok(results.has(path.join(root, file)), `${file} was not linted`);
      assert.deepEqual(
        messagesOf(file).map(
          (it) => `${file}:${it.line} ${it.ruleId} ${it.message}`,
        ),
        [],
      );
    }
  });
});
