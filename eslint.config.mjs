import globals from 'globals';

export default [
  { ignores: ['data/', 'workspaces/', 'secrets/', 'test-results/', 'playwright-report/', 'panel/public/vendor/'] },
  {
    files: ['**/*.{js,mjs}'],
    languageOptions: { globals: globals.node },
    rules: { 'no-undef': 'error' },
  },
  {
    files: ['panel/public/**/*.js', 'selfhost/public/**/*.js', 'gateway/gateway.js', 'test/**/*.mjs'],
    languageOptions: { globals: globals.browser },
  },
  {
    files: ['panel/public/terminal.js', 'test/browser/*terminal*.mjs'],
    languageOptions: { globals: { Terminal: 'readonly', FitAddon: 'readonly' } },
  },
  {
    files: ['panel/{config,file-routes,rtc-network,werift-guards}.mjs', 'panel/public/connection-trace-ui.js', 'scripts/{check-maintenance,deploy-dependencies,selfhost-packages}.mjs'],
    rules: { 'no-unused-vars': ['error', { argsIgnorePattern: '^_', caughtErrors: 'none' }] },
  },
];
