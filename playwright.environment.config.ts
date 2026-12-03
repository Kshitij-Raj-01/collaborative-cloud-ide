import { defineConfig, devices } from '@playwright/test';
import { randomUUID } from 'node:crypto';
export default defineConfig({
  testDir: './tests/environment-browser', workers: 1, forbidOnly: !!process.env.CI, retries: process.env.CI ? 1 : 0, reporter: 'list', timeout: 60000,
  use: { baseURL: 'http://127.0.0.1:5184', trace: 'retain-on-failure' }, projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: [
    { command: 'npm run dev:web -- --port 5184 --bypass-lock', url: 'http://127.0.0.1:5184', env: { VITE_COLLABORATION_URL: 'ws://127.0.0.1:23144' }, reuseExistingServer: false },
    { command: 'npm run dev:sync', url: 'http://127.0.0.1:23144', env: { COLLABORATION_PORT: '23144', COLLABORATION_WEB_PORT: '5184', WORKSPACE_DATA_DIR: `work/environment-browser-${randomUUID()}`, COLLABORATION_TEST_LEGACY: '0' }, reuseExistingServer: false },
  ],
});
