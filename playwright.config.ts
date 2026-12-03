import { defineConfig, devices } from '@playwright/test';
import { randomUUID } from 'node:crypto';

export default defineConfig({
  testDir: './tests/browser',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: 'list',
  use: { baseURL: 'http://127.0.0.1:5174', trace: 'retain-on-failure' },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  // Dedicated test services never reuse or restart a user's active dev room.
  webServer: [
    {
      command: 'npm run dev:web -- --port 5174 --bypass-lock',
      url: 'http://127.0.0.1:5174',
      env: { VITE_COLLABORATION_URL: 'ws://127.0.0.1:23135' },
      reuseExistingServer: false,
    },
    {
      command: 'npm run dev:sync',
      url: 'http://127.0.0.1:23135',
      env: { COLLABORATION_PORT: '23135', COLLABORATION_WEB_PORT: '5174', WORKSPACE_DATA_DIR: `work/browser-${randomUUID()}`, COLLABORATION_TEST_LEGACY: '1' },
      reuseExistingServer: false,
    },
  ],
});
