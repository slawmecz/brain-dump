import { defineConfig, type Project } from "@playwright/test";

// Another copy of the project can run its tests at the same time on its own port.
const port = Number(process.env.E2E_PORT) || 5190;

// Chrome, or BROWSER=firefox or BROWSER=webkit (Safari's engine), as GitHub runs them
// (.github/workflows/browsers.yml).
const browser = process.env.BROWSER ?? "chrome";
const engine =
  browser === "chrome" ? { channel: "chrome" } : { browserName: browser as "firefox" | "webkit" };

interface Screen {
  name: string;
  width: number;
  height: number;
  /** Pixel density of a phone; desktops and the tablet stay at 1. */
  phone?: number;
}

const screens: Screen[] = [
  { name: "1366x768", width: 1366, height: 768 },
  { name: "1920x1080", width: 1920, height: 1080 },
  { name: "1024x1024", width: 1024, height: 1024 },
  { name: "1920x1920", width: 1920, height: 1920 },
  { name: "768x1024", width: 768, height: 1024 },
  { name: "390x844", width: 390, height: 844, phone: 3 },
  { name: "360x640", width: 360, height: 640, phone: 2 },
];

const device = ({ width, height, phone }: Screen): Project["use"] => ({
  viewport: { width, height },
  deviceScaleFactor: phone ?? 1,
  // Firefox has no phone mode in Playwright: there a phone is a small window with touch.
  isMobile: !!phone && browser !== "firefox",
  hasTouch: !!phone,
});

// The demo server keeps every change in memory for all tests, so the ones that change
// something run after the screens have been checked.
const edits: Project[] = screens
  .filter((screen) => screen.name === "1366x768" || screen.name === "390x844")
  .map((screen) => ({
    name: `${screen.name} edits`,
    testIgnore: ["screens.spec.ts", "modern.spec.ts", "speed.spec.ts"],
    dependencies: screens.map((s) => s.name),
    use: device(screen),
  }));

export default defineConfig({
  testDir: "e2e",
  fullyParallel: true,
  workers: 8,
  forbidOnly: !!process.env.CI,
  // A busy GitHub machine once kept the app loading for 20 seconds. There a failed test runs once
  // more and, passing, is reported as flaky by name, instead of stopping the tests after it.
  retries: process.env.CI ? 1 : 0,
  use: {
    baseURL: `http://localhost:${port}`,
    ...engine,
    locale: "pl-PL",
    // Scrollbars take room from the tables on a real laptop, so keep them in the tests too.
    launchOptions: { ignoreDefaultArgs: ["--hide-scrollbars"] },
  },
  webServer: {
    // Vite refuses a second dev server for the project (`npm run demo` may be running) without
    // --bypass-lock.
    command: `npx vite --mode demo --port ${port} --strictPort --bypass-lock`,
    url: `http://localhost:${port}`,
    reuseExistingServer: false,
  },
  projects: [
    ...screens.map((screen) => ({
      name: screen.name,
      testMatch: ["screens.spec.ts", "modern.spec.ts"],
      use: device(screen),
    })),
    ...edits,
    // Timings mean little while other tests share the computer, so this one runs alone, last.
    {
      name: "speed",
      testMatch: "speed.spec.ts",
      dependencies: edits.map((project) => project.name!),
      use: device(screens[0]),
    },
  ],
});
