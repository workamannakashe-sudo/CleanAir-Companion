/**
 * Modern ESLint Flat Configuration for CleanAir Companion.
 * Uses standard ECMAScript 2022 module rules.
 */
export default [
  {
    files: ['**/*.js'],
    languageOptions: {
      ecmaVersion: 2022,
      sourceType: 'module',
    },
    rules: {
      'no-unused-vars': ['warn', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }],
      'no-undef': 'off',
      'no-const-assign': 'error',
      'no-duplicate-imports': 'error',
      'prefer-const': 'warn',
    },
  },
];
