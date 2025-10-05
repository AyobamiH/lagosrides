module.exports = {
  root: true,
  env: { node: true, es2022: true, jest: true },
  parserOptions: { ecmaVersion: 'latest', sourceType: 'module' },
  extends: [ 'eslint:recommended', 'plugin:promise/recommended', 'plugin:import/recommended', 'prettier' ],
  plugins: ['promise','import'],
  rules: {
    'no-unused-vars': ['warn', { args: 'none', ignoreRestSiblings: true }],
    'no-console': ['warn', { allow: ['warn','error','info'] }],
    'promise/always-return': 'off',
    'import/no-unresolved': 'off',
    'import/newline-after-import': ['warn', { count: 1 }]
  },
  overrides: [ { files: ['tests/**'], rules: { 'no-console': 'off' } } ]
};