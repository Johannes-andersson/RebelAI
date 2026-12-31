// @vitest-environment node
import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";

const publicDir = path.resolve(process.cwd(), "public");

describe("PWA assets", () => {
  it("provides a valid web app manifest with standalone display and existing icons", () => {
    const manifestPath = path.join(publicDir, "manifest.webmanifest");
    const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8")) as {
      name: string;
      short_name: string;
      start_url: string;
      display: string;
      icons: Array<{ src: string; sizes: string; type: string; purpose?: string }>;
    };

    expect(manifest.name).toBe("Rebel AI");
    expect(manifest.short_name).toBe("Rebel AI");
    expect(manifest.display).toBe("standalone");
    expect(manifest.start_url).toBe("/chat");

    const sizes = manifest.icons.map((i) => i.sizes);
    expect(sizes).toContain("192x192");
    expect(sizes).toContain("512x512");
    expect(manifest.icons.some((i) => i.purpose === "maskable")).toBe(true);

    for (const icon of manifest.icons) {
      const iconFile = path.join(publicDir, icon.src.replace(/^\//, ""));
      expect(fs.existsSync(iconFile), `Missing icon ${icon.src}`).toBe(true);
    }

    expect(fs.existsSync(path.join(publicDir, "apple-touch-icon.png"))).toBe(true);
  });

  it("includes a service worker that skips /api/ requests", () => {
    const sw = fs.readFileSync(path.join(publicDir, "sw.js"), "utf8");
    expect(sw).toContain('addEventListener("fetch"');
    expect(sw).toContain('url.pathname.startsWith("/api/")');
  });
});
