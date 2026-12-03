import { defineConfig, devices } from '@playwright/test';
import { randomUUID } from 'node:crypto';
export default defineConfig({
  testDir: './tests/runtime-browser', workers: 1, forbidOnly: !!process.env.CI, retries: process.env.CI ? 1 : 0, reporter: 'list',
  use: { baseURL: 'http://127.0.0.1:5178', trace: 'retain-on-failure' }, projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: [
    { command: 'npm run dev:web -- --port 5178 --bypass-lock', url: 'http://127.0.0.1:5178', env: { VITE_COLLABORATION_URL: 'ws://127.0.0.1:23138' }, reuseExistingServer: false },
    { command: 'npm run dev:sync', url: 'http://127.0.0.1:23138', env: { COLLABORATION_PORT: '23138', COLLABORATION_WEB_PORT: '5178', WORKSPACE_DATA_DIR: `work/runtime-browser-${randomUUID()}`, COLLABORATION_TEST_LEGACY: '0' }, reuseExistingServer: false },
  ],
});
