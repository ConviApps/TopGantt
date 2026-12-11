import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  buildServiceWorkerSource,
  computePrecacheVersion,
} from "./swGenerator.ts";

describe("swGenerator & PWA manifest (M3)", () => {
  it("generates an offline service worker that precaches shell assets and bypasses cross-origin APIs", () => {
    const urls = [
      "/TopGantt/",
      "/TopGantt/index.html",
      "/TopGantt/assets/index-abc.js",
      "/TopGantt/assets/jspdf-xyz.js",
    ];
    const v1 = computePrecacheVersion(urls);
    const v2 = computePrecacheVersion([...urls, "/TopGantt/assets/extra.js"]);
    expect(v1).not.toBe(v2);

    const sw = buildServiceWorkerSource("/TopGantt/", urls, v1);
    expect(sw).toContain(`topgantt-shell-${v1}`);
    expect(sw).toContain("/TopGantt/index.html");
    expect(sw).toContain("/TopGantt/assets/jspdf-xyz.js");
    // Must bypass cross-origin (Google Drive / GIS) and non-GET requests
    expect(sw).toContain('request.method !== "GET"');
    expect(sw).toContain("url.origin !== self.location.origin");
    // Must clean up old caches on activate
    expect(sw).toContain("caches.delete(key)");
  });

  it("declares valid icon assets in public/manifest.webmanifest that exist on disk", () => {
    const publicDir = path.resolve(process.cwd(), "public");
    const manifest = JSON.parse(
      fs.readFileSync(path.join(publicDir, "manifest.webmanifest"), "utf8"),
    ) as {
      icons?: Array<{ src: string; sizes: string; type: string }>;
    };

    expect(Array.isArray(manifest.icons)).toBe(true);
    expect(manifest.icons!.length).toBeGreaterThanOrEqual(2);

    for (const icon of manifest.icons!) {
      const filename = icon.src.replace(/^\/TopGantt\//, "");
      const fullPath = path.join(publicDir, filename);
      expect(fs.existsSync(fullPath)).toBe(true);
      expect(fs.statSync(fullPath).size).toBeGreaterThan(0);
    }
  });
});
