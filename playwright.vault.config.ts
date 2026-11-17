import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './scripts/browser',
  testMatch: 'vault.spec.ts',
  fullyParallel: false,
  workers: 1,
  // The first request may compile/prebundle the isolated Vite fixture on CI.
  timeout: 60_000,
  expect: { timeout: 15_000 },
  use: {
    baseURL: 'http://127.0.0.1:4178',
    channel: process.env.PLAYWRIGHT_CHANNEL || (process.platform === 'win32' ? 'chrome' : undefined),
    headless: true,
    viewport: { width: 390, height: 844 },
    trace: 'retain-on-failure'
  },
  webServer: {
    command: `"${process.execPath}" node_modules/vite/bin/vite.js --config scripts/browser/vite.config.ts --host 127.0.0.1 --port 4178 --strictPort`,
    url: 'http://127.0.0.1:4178/scripts/browser/vault.html',
    reuseExistingServer: false,
    // A cold dependency scan on shared Windows/CI machines can exceed a minute.
    timeout: 120_000
  }
});
