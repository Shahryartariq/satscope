import { defineConfig, devices } from "@playwright/test";

const PORT = 3210;
/** A second copy of the site that allows two checkups per visitor, to test the rate limit. */
const STRICT_PORT = 3212;
// PW_CHROME=1 uses the locally installed Google Chrome instead of Playwright's bundled browser.
const channel = process.env.PW_CHROME ? { channel: "chrome" as const } : {};

const testEnv = {
  SATSCOPE_SAMPLE_DATA: "1",
  NEXT_TELEMETRY_DISABLED: "1",
  SITE_URL: `http://localhost:${PORT}`,
  // Blank out anything a local .env sets: tests must never use a real key or report to the live analytics.
  GA_MEASUREMENT_ID: "",
  UNISAT_API_KEY: "",
  GOOGLE_SITE_VERIFICATION: "",
  ESPLORA_URL: "",
};

export default defineConfig({
  testDir: "tests/e2e",
  timeout: 30_000,
  fullyParallel: true,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [["github"], ["list"]] : "list",
  use: { baseURL: `http://localhost:${PORT}`, trace: "retain-on-failure" },
  projects: [
    { name: "desktop", use: { ...devices["Desktop Chrome"], ...channel } },
    { name: "mobile", use: { ...devices["Pixel 7"], ...channel } },
  ],
  // Started one after the other, so the second server uses the build the first one made.
  webServer: [
    {
      command: `npm run build && npx next start -p ${PORT}`,
      url: `http://localhost:${PORT}`,
      timeout: 240_000,
      reuseExistingServer: !process.env.CI,
      env: { ...testEnv, SATSCOPE_VISITOR_LIMIT: "100000" },
    },
    {
      command: `npx next start -p ${STRICT_PORT}`,
      url: `http://localhost:${STRICT_PORT}`,
      timeout: 60_000,
      reuseExistingServer: !process.env.CI,
      env: { ...testEnv, SATSCOPE_VISITOR_LIMIT: "2" },
    },
  ],
});
