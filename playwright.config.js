const { defineConfig, devices } = require('@playwright/test');

const port = 3010;
const baseURL = `http://127.0.0.1:${port}`;

module.exports = defineConfig({
  testDir: './tests/e2e',
  timeout: 30000,
  expect: { timeout: 10000 },
  fullyParallel: false,
  workers: 1,
  use: {
    baseURL,
    ...devices['Desktop Chrome'],
  },
  webServer: {
    command: 'node src/server.js',
    url: `${baseURL}/api/health`,
    reuseExistingServer: false,
    timeout: 20000,
    env: {
      ...process.env,
      PORT: String(port),
      AZURE_DEVOPS_ORG: 'AzureDevOps',
      AZURE_DEVOPS_PAT: '',
      LOG_LEVEL: 'error',
    },
  },
});
