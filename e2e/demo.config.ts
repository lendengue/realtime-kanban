import { defineConfig, devices } from '@playwright/test';

/** Records docs/demo.gif (see demo/record-demo.spec.ts). Not part of the test suite. */
export default defineConfig({
  testDir: './demo',
  workers: 1,
  reporter: 'list',
  use: {
    ...devices['Desktop Chrome'],
    baseURL: process.env.E2E_BASE_URL ?? 'http://localhost:5173',
  },
});
