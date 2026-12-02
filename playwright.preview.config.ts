import { defineConfig, devices } from '@playwright/test';
import { randomUUID } from 'node:crypto';
export default defineConfig({
  testDir: './tests/preview-browser', workers: 1, forbidOnly: !!process.env.CI, retries: process.env.CI ? 1 : 0, reporter: 'list',
  use: { baseURL: 'http://127.0.0.1:5180', trace: 'retain-on-failure' }, projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: [
    { command: 'npm run dev:web -- --port 5180 --bypass-lock', url: 'http://127.0.0.1:5180', env: { VITE_COLLABORATION_URL: 'ws://127.0.0.1:43140' }, reuseExistingServer: false },
    { command: 'npm run dev:sync', url: 'http://127.0.0.1:43140', env: { COLLABORATION_PORT: '43140', COLLABORATION_WEB_PORT: '5180', WORKSPACE_DATA_DIR: `work/preview-browser-${randomUUID()}`, COLLABORATION_TEST_LEGACY: '0' }, reuseExistingServer: false },
  ],
});
