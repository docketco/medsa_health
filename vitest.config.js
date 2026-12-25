const { defineConfig } = require('vitest/config');

module.exports = defineConfig({
  test: {
    // e2e/ holds Playwright specs (run via `npm run test:e2e`, a separate
    // test runner with its own test/expect) - without this they'd also
    // match vitest's default *.spec.js glob and fail under the wrong
    // runner entirely.
    exclude: ['**/node_modules/**', 'e2e/**'],
  },
});
