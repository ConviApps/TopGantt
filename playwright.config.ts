import { defineConfig } from "@playwright/test";

// Ensure local preview server checks bypass any system HTTP_PROXY
process.env.NO_PROXY = [process.env.NO_PROXY, "127.0.0.1", "localhost"]
  .filter(Boolean)
  .join(",");
process.env.no_proxy = process.env.NO_PROXY;
delete process.env.http_proxy;
delete process.env.https_proxy;
delete process.env.HTTP_PROXY;
delete process.env.HTTPS_PROXY;

export default defineConfig({
  testDir: "./e2e",
  timeout: 30_000,
  retries: process.env.CI ? 1 : 0,
  use: {
    baseURL: "http://127.0.0.1:4173/TopGantt/",
    acceptDownloads: true,
    ...(process.env.CI
      ? {}
      : {
          channel: "chrome",
          launchOptions: { args: ["--no-proxy-server"] },
        }),
  },
  webServer: {
    command: "node ./node_modules/vite/bin/vite.js preview --host 127.0.0.1 --port 4173 --strictPort",
    url: "http://127.0.0.1:4173/TopGantt/",
    reuseExistingServer: false,
    timeout: 20_000,
  },
});
