'use strict';
const { defineConfig, devices } = require('@playwright/test');

module.exports = defineConfig({
  testDir: 'e2e',
  forbidOnly: !!process.env.CI,
  reporter: 'list',
  use: { ...devices['Pixel 7'], baseURL: 'http://localhost:8123/' },
  webServer: { command: 'node tools/serve.js', env: { PORT: '8123' }, url: 'http://localhost:8123/' },
});
