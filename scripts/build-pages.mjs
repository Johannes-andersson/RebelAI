import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const PORT = 18923;
const HOST = "127.0.0.1";
const BASE_URL = `http://${HOST}:${PORT}`;
const OUT_DIR = path.resolve(process.cwd(), ".output/public");
const ROUTES = [
  "/",
  "/chat",
  "/models",
  "/files",
  "/tasks",
  "/calendar",
  "/reminders",
  "/settings",
];

async function waitForServer(timeoutMs = 15000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(`${BASE_URL}/`);
      if (res.ok) return;
    } catch {
      /* waiting for server startup */
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error("Timed out waiting for local Nitro server to start.");
}

async function main() {
  const server = spawn(process.execPath, [".output/server/index.mjs"], {
    env: { ...process.env, HOST, PORT: String(PORT) },
    stdio: "pipe",
  });

  try {
    await waitForServer();

    for (const route of ROUTES) {
      const res = await fetch(`${BASE_URL}${route}`);
      if (!res.ok) throw new Error(`Failed to prerender ${route}: HTTP ${res.status}`);
      const html = await res.text();
      const target =
        route === "/"
          ? path.join(OUT_DIR, "index.html")
          : path.join(OUT_DIR, route.slice(1), "index.html");
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, html, "utf8");
      console.log(`Prerendered ${route} -> ${path.relative(process.cwd(), target)}`);
    }

    // SPA fallback for unknown client routes on Cloudflare Pages
    fs.copyFileSync(path.join(OUT_DIR, "index.html"), path.join(OUT_DIR, "404.html"));

    // Proper PWA MIME & cache headers for Cloudflare Pages
    fs.writeFileSync(
      path.join(OUT_DIR, "_headers"),
      [
        "/sw.js",
        "  Cache-Control: no-cache",
        "  Content-Type: application/javascript; charset=utf-8",
        "",
        "/manifest.webmanifest",
        "  Cache-Control: no-cache",
        "  Content-Type: application/manifest+json; charset=utf-8",
        "",
      ].join("\n"),
      "utf8",
    );
    console.log("Wrote Cloudflare Pages _headers and 404.html.");
  } finally {
    server.kill("SIGTERM");
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
