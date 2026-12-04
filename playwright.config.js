import { defineConfig } from '@playwright/test';

const baseURL = 'http://127.0.0.1:4186';

export default defineConfig({
  testDir: './tests',
  testMatch: '**/*.spec.js',
  workers: 1,
  timeout: 60_000,
  expect: { timeout: 15_000 },
  forbidOnly: Boolean(process.env.CI),
  reporter: 'list',
  use: {
    baseURL,
    viewport: { width: 1200, height: 800 },
    reducedMotion: 'reduce',
    launchOptions: { args: ['--enable-unsafe-swiftshader'] },
  },
  webServer: {
    command: 'vite preview --host 127.0.0.1 --port 4186 --strictPort',
    url: baseURL,
    reuseExistingServer: false,
  },
});
