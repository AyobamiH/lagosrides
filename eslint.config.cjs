// ESLint flat config for backend (CommonJS variant)
const js = require('@eslint/js');
const pluginPromise = require('eslint-plugin-promise');
const pluginImport = require('eslint-plugin-import');

module.exports = [
  js.configs.recommended,
  {
    files: ['**/*.js', '**/*.cjs'],
    languageOptions: {
      ecmaVersion: 2022,
      sourceType: 'commonjs',
      globals: {
        // Node globals
        process: 'readonly',
        __dirname: 'readonly',
        console: 'readonly',
        setTimeout: 'readonly',
        clearTimeout: 'readonly',
        setInterval: 'readonly',
        clearInterval: 'readonly',
        Buffer: 'readonly'
      }
    },
    plugins: { promise: pluginPromise, import: pluginImport },
    rules: {
      'no-unused-vars': ['warn', { args: 'none', ignoreRestSiblings: true }],
      'no-console': ['warn', { allow: ['warn', 'error', 'info'] }],
      'promise/always-return': 'off',
      'import/no-unresolved': 'off',
      'import/newline-after-import': ['warn', { count: 1 }],
      // Allow intentionally empty blocks across codebase (Option A quick win)
      'no-empty': ['off']
    }
  },
  {
    files: ['tests/**'],
    languageOptions: {
      globals: {
        // Jest globals
        describe: 'readonly',
        test: 'readonly',
        it: 'readonly',
        beforeAll: 'readonly',
        afterAll: 'readonly',
        beforeEach: 'readonly',
        afterEach: 'readonly',
        expect: 'readonly',
        jest: 'readonly',
        // Node timers & Buffer for tests
        setInterval: 'readonly',
        clearInterval: 'readonly',
        setTimeout: 'readonly',
        clearTimeout: 'readonly',
        Buffer: 'readonly'
      }
    },
    rules: {
      'no-console': 'off',
      'no-empty': 'off',
      'no-unused-vars': 'off'
    }
  }
];