const CACHE_NAME = "rebel-ai-static-v3";
const PRECACHE_URLS = [
  "/manifest.webmanifest",
  "/apple-touch-icon-v2.png",
  "/icons/rebel-icon-192-v2.png",
  "/icons/rebel-icon-512-v2.png",
];

const OFFLINE_HTML = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
  <meta name="theme-color" content="#181716" />
  <title>Rebel AI — Server Offline</title>
  <style>
    :root { color-scheme: dark; }
    body {
      margin: 0;
      min-height: 100vh;
      display: flex;
      align-items: center;
      justify-content: center;
      background: #181716;
      color: #f3f1ed;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      padding: 24px;
      box-sizing: border-box;
    }
    .card {
      max-width: 420px;
      width: 100%;
      background: #21201e;
      border: 1px solid rgba(255,255,255,0.08);
      border-radius: 16px;
      padding: 28px;
      text-align: center;
    }
    .mark {
      width: 44px;
      height: 44px;
      border-radius: 10px;
      background: #d98b4a;
      color: #1b120a;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      font-weight: 700;
      font-size: 22px;
      margin-bottom: 16px;
    }
    h1 { font-size: 20px; margin: 0 0 8px; font-weight: 600; }
    p { font-size: 14px; line-height: 1.5; color: #a7a39b; margin: 0 0 20px; }
    code {
      background: #2b2926;
      color: #f3f1ed;
      padding: 2px 6px;
      border-radius: 4px;
      font-size: 12px;
    }
    button {
      background: #d98b4a;
      color: #1b120a;
      border: 0;
      border-radius: 10px;
      padding: 10px 18px;
      font-size: 14px;
      font-weight: 600;
      cursor: pointer;
    }
    button:hover { filter: brightness(1.07); }
  </style>
</head>
<body>
  <div class="card">
    <div class="mark">R</div>
    <h1>Rebel AI server isn’t running</h1>
    <p>Start your local Rebel AI server (for example <code>npm run start</code> or <code>npm run dev</code>) and then retry.</p>
    <button onclick="location.reload()">Try again</button>
  </div>
</body>
</html>`;

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) => cache.addAll(PRECACHE_URLS))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(keys.filter((key) => key !== CACHE_NAME).map((key) => caches.delete(key))),
      )
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  // Never cache local API routes or SSE streams.
  if (url.pathname.startsWith("/api/")) return;

  if (request.mode === "navigate") {
    event.respondWith(
      fetch(request).catch(
        () =>
          new Response(OFFLINE_HTML, {
            status: 503,
            headers: { "content-type": "text/html; charset=utf-8" },
          }),
      ),
    );
    return;
  }

  // Static assets: cache-first with background refresh.
  if (
    url.pathname.startsWith("/assets/") ||
    url.pathname.startsWith("/icons/") ||
    PRECACHE_URLS.includes(url.pathname)
  ) {
    event.respondWith(
      caches.open(CACHE_NAME).then(async (cache) => {
        const cached = await cache.match(request);
        const network = fetch(request)
          .then((response) => {
            if (response.ok) cache.put(request, response.clone());
            return response;
          })
          .catch(() => cached);
        return cached ?? network;
      }),
    );
  }
});
