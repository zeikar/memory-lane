import { defineConfig, devices } from '@playwright/test';

// Whole rounds in a real browser, on a made-up map; see e2e/.
export default defineConfig({
  testDir: 'e2e',
  fullyParallel: true,
  forbidOnly: true,
  reporter: 'list',
  use: { baseURL: 'http://localhost:5199/memory-lane/' },
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'] } },
    { name: 'phone', use: { ...devices['Pixel 7'] } },
  ],
  webServer: {
    // The production build, since that is what gets deployed.
    command: 'npm run build && npm run preview -- --port 5199 --strictPort',
    url: 'http://localhost:5199/memory-lane/',
    // Shows a type error from the build; without it the run only says the server didn't start.
    stdout: 'pipe',
  },
});
