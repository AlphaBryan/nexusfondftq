// @ts-check
import eslint from '@eslint/js';
import tseslint from '@typescript-eslint/eslint-plugin';
import tsparser from '@typescript-eslint/parser';
import prettierConfig from 'eslint-config-prettier';
import globals from 'globals';

export default [
  eslint.configs.recommended,
  {
    files: ['**/*.ts'],
    languageOptions: {
      parser: tsparser,
      parserOptions: {
        project: './tsconfig.json',
      },
      globals: {
        ...globals.node,
      },
    },
    plugins: {
      '@typescript-eslint': tseslint,
    },
    rules: {
      ...tseslint.configs.recommended.rules,
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_' }],
      '@typescript-eslint/explicit-module-boundary-types': 'off',
      // tsc verifie deja les references non definies (y compris les types
      // ambiants comme NodeJS.*) ; no-undef ne comprend pas les positions de type.
      'no-undef': 'off',
    },
  },
  {
    files: ['public/**/*.js'],
    languageOptions: {
      globals: {
        ...globals.browser,
      },
    },
  },
  prettierConfig,
  {
    // .claude/skills et .agents/skills contiennent du code vendorise par des
    // plugins Copilot/Claude tiers (impeccable, taste-skill) : pas notre code.
    ignores: ['dist/**', 'node_modules/**', '.claude/**', '.agents/**', 'public/knight-dragon/index.d.ts'],
  },
];
