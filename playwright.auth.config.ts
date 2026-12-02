import { defineConfig, devices } from '@playwright/test';
import { randomUUID } from 'node:crypto';
export default defineConfig({
  testDir: './tests/auth', workers: 1, forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0, reporter: 'list',
  use: { baseURL: 'http://127.0.0.1:5176', trace: 'retain-on-failure' },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: [
    { command: 'npm run dev:web -- --port 5176 --bypass-lock', url: 'http://127.0.0.1:5176', env: { VITE_COLLABORATION_URL: 'ws://127.0.0.1:43136' }, reuseExistingServer: false },
    { command: 'npm run dev:sync', url: 'http://127.0.0.1:43136', env: { COLLABORATION_PORT: '43136', COLLABORATION_WEB_PORT: '5176', WORKSPACE_DATA_DIR: `work/auth-${randomUUID()}`, COLLABORATION_TEST_LEGACY: '0' }, reuseExistingServer: false },
  ],
});
