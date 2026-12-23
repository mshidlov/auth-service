const tsPlugin = require('@typescript-eslint/eslint-plugin');
const prettierConfig = require('eslint-config-prettier');

// Violations that predate a rule are frozen in eslint-suppressions.json; fix
// new ones instead of adding to it. See "Lint/format" in CLAUDE.md.
module.exports = [
  {
    ignores: [
      'eslint.config.js',
      '.claude/**',
      'dist/**',
      'html-report/**',
      'src/generated/**',
    ],
  },
  { linterOptions: { reportUnusedDisableDirectives: 'error' } },
  ...tsPlugin.configs['flat/recommended-type-checked'],
  {
    files: ['**/*.ts'],
    languageOptions: {
      parserOptions: {
        projectService: true,
        tsconfigRootDir: __dirname,
      },
    },
    rules: {
      '@typescript-eslint/no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_' },
      ],
      '@typescript-eslint/ban-ts-comment': [
        'error',
        {
          'ts-expect-error': 'allow-with-description',
          'ts-ignore': true,
          'ts-nocheck': true,
          minimumDescriptionLength: 10,
        },
      ],
      'no-console': 'error',
      complexity: ['error', 15],
      'max-lines-per-function': [
        'error',
        { max: 60, skipBlankLines: true, skipComments: true },
      ],
    },
  },
  {
    // Repositories are the only layer that talks to Prisma. Modules may still
    // register PrismaService as a provider, and model types may be used anywhere.
    files: ['src/**/*.ts'],
    ignores: [
      'src/data-access/**',
      'src/**/*.repository.ts',
      'src/**/*.module.ts',
      'src/**/*.spec.ts',
    ],
    rules: {
      '@typescript-eslint/no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: ['**/generated/prisma/**', '@prisma/*'],
              allowTypeImports: true,
              message:
                'Only repositories talk to Prisma: move the query to a *.repository.ts file, or use `import type` for a model type.',
            },
            {
              group: ['**/data-access', '**/data-access/**'],
              importNames: ['PrismaService'],
              message:
                'Only repositories talk to Prisma: move the query to a *.repository.ts file.',
            },
          ],
        },
      ],
    },
  },
  {
    // describe() bodies are long, and stubs are async without awaiting.
    files: ['**/*.spec.ts', '**/*.e2e-spec.ts'],
    rules: {
      'max-lines-per-function': 'off',
      '@typescript-eslint/require-await': 'off',
      '@typescript-eslint/unbound-method': 'off',
    },
  },
  prettierConfig,
];
