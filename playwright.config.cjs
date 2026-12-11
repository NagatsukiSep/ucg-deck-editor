const { defineConfig } = require('@playwright/test');

const baseURL = 'http://127.0.0.1:3215';

module.exports = defineConfig({
  testDir: './tests/e2e',
  use: {
    baseURL,
    browserName: 'chromium',
    locale: 'ja-JP',
    serviceWorkers: 'block',
  },
  webServer: {
    command: 'next dev --hostname 127.0.0.1 --port 3215',
    url: baseURL,
  },
});
