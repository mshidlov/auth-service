const prettierRecommended = require('eslint-plugin-prettier/recommended');
const conventions = require('./eslint-rules/config');

module.exports = [
  {
    ignores: [
      'eslint.config.js',
      'dist/**',
      'html-report/**',
      'src/generated/**',
    ],
  },
  ...conventions(__dirname),
  { ...prettierRecommended, files: ['**/*.ts'] },
];
