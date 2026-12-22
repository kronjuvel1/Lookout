// ESLint: catches mistakes the syntax check can't, such as unused or undefined names.
// Run with npm run lint (part of npm run check).
import js from '@eslint/js';
import globals from 'globals';

export default [
  { ignores: ['node_modules/', 'public/vendor/', 'deploy/', 'infra/', 'ansible/'] },
  js.configs.recommended,
  {
    languageOptions: { ecmaVersion: 'latest', sourceType: 'module' },
    rules: {
      'no-unused-vars': ['error', { args: 'none', caughtErrors: 'none' }],
      'no-empty': ['error', { allowEmptyCatch: true }],
      eqeqeq: ['error', 'smart'],
      'no-var': 'error',
      'prefer-const': ['error', { destructuring: 'all' }],
      // The sanitizers strip control characters on purpose.
      'no-control-regex': 'off',
    },
  },
  // Browser code: the pages under public/. engine.js, rules.js, demo.js and report/ also run on the server.
  { files: ['public/**/*.js'], languageOptions: { globals: { ...globals.browser } } },
  { files: ['server/**/*.js', 'scripts/**/*.js', 'test/**/*.js', 'eslint.config.js', 'public/js/report/**/*.js', 'public/js/engine.js', 'public/js/demo.js'], languageOptions: { globals: { ...globals.node } } },
  // Browser tests pass functions to page.evaluate(), which run in the page.
  { files: ['test/browser/**/*.js'], languageOptions: { globals: { ...globals.browser, ...globals.node } } },
];
