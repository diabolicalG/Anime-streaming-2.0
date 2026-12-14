import { defineConfig } from '@playwright/test';

/**
 * Browser (e2e) tests. These drive the real Vite dev server + backend,
 * so they need the dev stack running (`npm run dev` at the repo root)
 * and network access to the AniList GraphQL API.
 */
export default defineConfig({
  testDir: './e2e',
  timeout: 300_000,
  expect: { timeout: 20_000 },
  fullyParallel: false,
  workers: 1,
  use: {
    baseURL: 'http://localhost:5173',
    headless: true,
    viewport: { width: 1440, height: 900 },
  },
  webServer: {
    command: 'npm run dev',
    url: 'http://localhost:5173',
    reuseExistingServer: true,
    timeout: 120_000,
  },
});
