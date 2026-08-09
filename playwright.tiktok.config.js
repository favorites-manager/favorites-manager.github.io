// @ts-check
import { defineConfig } from '@playwright/test';

/**
 * Config for the TikTok liveness/sound checker.
 * Run with: npx playwright test --config=playwright.tiktok.config.js
 * Or:       LIMIT=50 npx playwright test --config=playwright.tiktok.config.js
 */
export default defineConfig({
  testDir: './tests',
  testMatch: 'check-tiktok-videos.spec.js',

  // One video at a time — avoids rate limiting and keeps console output readable
  fullyParallel: false,
  workers: 1,
  retries: 0,

  // The single test loops through all videos; 24h ceiling so it never times out mid-run
  timeout: 24 * 60 * 60 * 1000,

  // List reporter keeps the console clean for long runs; no HTML report needed
  reporter: 'list',

  use: {
    headless: true,

    // Use real Chrome if installed; falls back to the bundled Chromium otherwise.
    channel: 'chrome',

    viewport: { width: 1280, height: 800 },
    trace: 'off',
    video: 'off',
    screenshot: 'off',

    // Suppress the automation banner that TikTok's bot detection looks for
    launchOptions: {
      args: ['--disable-blink-features=AutomationControlled'],
    },
  },

  projects: [
    {
      name: 'chrome',
    },
  ],
});
