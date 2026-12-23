const fs = require('node:fs');
const path = require('node:path');
const tsPlugin = require('@typescript-eslint/eslint-plugin');
const local = {
  meta: { name: 'auth-service-conventions' },
  rules: {
    ...require('./syntax-rules'),
    ...require('./project-rules'),
    ...require('./typed-rules'),
  },
};

const SPECS = ['**/*.spec.ts', '**/*.e2e-spec.ts'];
const src = (role) => `src/**/*.${role}.ts`;

// ---- no-restricted-syntax -------------------------------------------------
// A later config block replaces the options of an earlier one, so every block
// below lists everything that applies to its files.
const processEnv = {
  selector: "MemberExpression[object.name='process'][property.name='env']",
  message: 'Read configuration through a *.config.ts provider.',
};
const requestUser = {
  selector:
    "MemberExpression[object.name=/^req(uest)?$/][property.name='user']",
  message: 'Read the caller with @JwtPayload().',
};
const plainError = {
  selector: "ThrowStatement > NewExpression[callee.name='Error']",
  message: 'Throw a Nest exception, so the client gets a meaningful status.',
};
const conflictStatus = {
  selector:
    "ThrowStatement > NewExpression[callee.name=/Exception$/][callee.name!='ConflictException'] :matches(Literal[value=/already (exists?|registered|in use|taken)|is taken|duplicate/i], TemplateElement[value.raw=/already (exists?|registered|in use|taken)|is taken|duplicate/i])",
  message: 'Answer duplicates with ConflictException (409).',
};
const prismaErrorCode = {
  selector: 'Literal[value=/^P2\\d{3}$/]',
  message:
    'Translate Prisma error codes into named exceptions in the repository.',
};
const providedPrisma = {
  selector:
    "Property[key.name='providers'] > ArrayExpression > Identifier[name='PrismaService']",
  message: 'DataAccessModule already provides PrismaService globally.',
};
const syntax = (...options) => ({
  'no-restricted-syntax': options.length ? ['error', ...options] : 'off',
});

// ---- no-restricted-imports ------------------------------------------------
const anywhere = [
  { regex: '^src/', message: 'Use a relative path.' },
  {
    regex: 'data-access/user\\.repository$',
    message: 'This is an unused duplicate of AuthenticationRepository.',
  },
];
const prismaAccess = [
  {
    regex: '(^|/)data-access(/|$)',
    importNames: ['PrismaService'],
    message: 'Only repositories talk to Prisma.',
  },
  {
    regex: '/generated/prisma/',
    importNames: ['Prisma', 'PrismaClient'],
    message: 'Only repositories talk to Prisma.',
  },
];
const imports = (...patterns) => ({
  '@typescript-eslint/no-restricted-imports': [
    'error',
    { patterns: [...anywhere, ...patterns] },
  ],
});

// These two names are part of the public API. Both naming options need the
// filter: one that has it takes precedence over one that does not.
const notPublicName = {
  regex: '^(access_token|refresh_token)$',
  match: false,
};

// Without the client its types are `any`: typed rules go silent, and ESLint
// then suggests pruning suppressions that are still needed.
function requirePrismaClient(rootDir) {
  const client = path.join(rootDir, 'src/generated/prisma/client.ts');
  if (!fs.existsSync(client)) {
    throw new Error(
      'The Prisma client is missing. Run "npm run db:generate" before linting.',
    );
  }
}

const conventions = (rootDir) => [
  ...tsPlugin.configs['flat/recommended'].map((config) => ({
    ...config,
    files: ['**/*.ts'],
  })),
  {
    files: ['**/*.ts'],
    languageOptions: {
      parserOptions: {
        project: 'tsconfig.json',
        tsconfigRootDir: rootDir,
        sourceType: 'module',
      },
    },
    rules: {
      '@typescript-eslint/no-explicit-any': 'off',
      '@typescript-eslint/no-unused-vars': [
        'error',
        { args: 'all', argsIgnorePattern: '^_' },
      ],
      '@typescript-eslint/no-floating-promises': 'error',
      '@typescript-eslint/no-misused-promises': 'error',
      'no-console': 'error',
    },
  },
  {
    files: ['src/**/*.ts'],
    ignores: SPECS,
    plugins: { local },
    rules: {
      ...syntax(processEnv),
      ...imports(...prismaAccess),
      '@typescript-eslint/prefer-readonly': 'error',
      '@typescript-eslint/naming-convention': [
        'error',
        {
          selector: [
            'classProperty',
            'classMethod',
            'classicAccessor',
            'parameter',
            'parameterProperty',
          ],
          format: ['camelCase'],
          leadingUnderscore: 'allow',
          filter: notPublicName,
        },
        {
          selector: 'classProperty',
          modifiers: ['static', 'readonly'],
          format: ['camelCase', 'UPPER_CASE'],
          leadingUnderscore: 'allow',
          filter: notPublicName,
        },
        { selector: 'typeLike', format: ['PascalCase'] },
      ],
      'local/no-sensitive-log': 'error',
      'local/file-naming': 'error',
      'local/import-via-index': 'error',
    },
  },
  {
    files: ['src/**/entities/*.ts'],
    ignores: SPECS,
    rules: {
      'max-classes-per-file': ['error', 1],
      'local/entity-exported': 'error',
      'local/derive-dto': 'error',
    },
  },
  {
    files: [src('controller')],
    rules: {
      ...syntax(processEnv, requestUser, prismaErrorCode),
      ...imports(
        ...prismaAccess,
        { regex: '\\.repository$', message: 'Call a service instead.' },
        { regex: '/generated/prisma/', message: 'Use a DTO instead.' },
      ),
      '@typescript-eslint/explicit-function-return-type': [
        'error',
        { allowExpressions: true },
      ],
      'local/handler-logging': 'error',
      'local/route-params': 'error',
      'local/guarded-routes': 'error',
      'local/account-scope': 'error',
      'local/dto-contract': 'error',
    },
  },
  {
    files: [src('service')],
    rules: {
      ...syntax(processEnv, plainError, conflictStatus, prismaErrorCode),
      ...imports(
        ...prismaAccess,
        {
          regex: '\\.controller$',
          message: 'Services do not know controllers.',
        },
        { regex: '^express$', message: 'HTTP belongs in the controller.' },
      ),
      'local/id-conversion': 'error',
      'local/no-duplicate-mapper': 'error',
    },
  },
  {
    files: [src('repository')],
    rules: {
      ...imports(
        {
          regex: '^@nestjs/common$',
          importNamePattern: 'Exception$',
          message:
            'Throw a named exception and let the service map it to HTTP.',
        },
        {
          regex: '\\.(controller|(?<!prisma\\.)service)$',
          message: 'Repositories do not know services or controllers.',
        },
      ),
      'local/transaction-client': 'error',
      'local/atomic-writes': 'error',
      'local/user-soft-delete': 'error',
      'local/id-conversion': 'error',
    },
  },
  {
    files: [src('controller'), src('service')],
    rules: { 'local/no-prisma-row': 'error' },
  },
  {
    files: [src('controller'), src('module')],
    rules: { 'local/wired-to-app': 'error' },
  },
  {
    files: [src('controller'), src('service'), src('repository')],
    rules: { 'local/has-spec': 'error' },
  },
  { files: [src('module')], rules: syntax(processEnv, providedPrisma) },
  // The places that are allowed to read the environment.
  { files: ['src/main.ts', src('config')], rules: syntax() },
  { files: ['src/app.module.ts'], rules: syntax(providedPrisma) },
  {
    files: ['src/data-access/**/*.ts'],
    ignores: SPECS,
    rules: { ...syntax(), ...imports() },
  },
  {
    files: SPECS,
    rules: {
      'no-restricted-syntax': [
        'error',
        {
          selector:
            'CallExpression[callee.name=/^(it|test)$/] > Literal[value=/^should\\b/i]',
          message:
            'Name the behaviour: "answers 404 for ...", not "should ...".',
        },
        {
          selector:
            "MemberExpression[object.name=/^(it|test|describe)$/][property.name='only']",
          message: 'Remove .only, it skips the other tests.',
        },
      ],
    },
  },
  {
    files: ['**/*.prisma'],
    plugins: { local },
    languageOptions: { parser: require('./prisma-parser') },
    rules: { 'local/prisma-naming': 'error' },
  },
];

module.exports = (rootDir) => {
  requirePrismaClient(rootDir);
  return conventions(rootDir);
};
