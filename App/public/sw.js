const CACHE = "un-lugar-shell-v19";
const installFiles = ["/manifest.webmanifest", "/quipu-44.png", "/quipu-180.png", "/quipu-192.png", "/quipu-512.png", "/quipu.ico"];

async function refreshWithDeadline(cache, milliseconds) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), milliseconds);
  try { return await refreshShell(cache, controller.signal); }
  finally { clearTimeout(timer); }
}

async function lazyAssets(signal) {
  try {
    const response = await fetch("/.vite/manifest.json", { cache: "reload", signal });
    if (!response.ok) return [];
    const manifest = await response.json();
    return [...new Set(Object.values(manifest).flatMap((entry) => [entry.file, ...(entry.css ?? [])])
      .filter((file) => typeof file === "string" && file.startsWith("assets/")).map((file) => "/" + file))];
  } catch (error) {
    if (signal.aborted) throw error;
    return [];
  }
}

async function refreshShell(cache, signal) {
  const page = await fetch("/", { cache: "reload", signal });
  if (!page.ok) throw new Error("No se pudo guardar la interfaz.");
  const html = await page.clone().text();
  const assets = [...new Set([...html.matchAll(/(?:src|href)="(\/assets\/[^"]+\.(?:js|css))"/g)]
    .map((match) => match[1]))];
  if (!assets.some((asset) => asset.endsWith(".js"))) throw new Error("La interfaz está incompleta.");
  // Sections loaded on demand (note editor, routines, weather, imports) are listed in the build manifest.
  assets.push(...await lazyAssets(signal));
  const missing = [];
  for (const url of new Set([...assets, ...installFiles])) {
    if (!(await cache.match(url))) missing.push(new Request(new URL(url, self.location.origin), { cache: "reload", signal }));
  }
  if (missing.length) await cache.addAll(missing);
  // Save the document only after all the files it references are available.
  await cache.put("/", page.clone());
  return page;
}

self.addEventListener("install", (event) => {
  event.waitUntil((async () => {
    await refreshWithDeadline(await caches.open(CACHE), 20_000);
    await self.skipWaiting();
  })());
});
self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter((key) => key.startsWith("un-lugar-shell-") && key !== CACHE).map((key) => caches.delete(key)));
    await self.clients.claim();
  })());
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  const url = new URL(request.url);
  if (request.method !== "GET" || url.origin !== self.location.origin || url.pathname.startsWith("/api/")) return;
  if (request.mode === "navigate") {
    event.respondWith((async () => {
      const cache = await caches.open(CACHE);
      const saved = await cache.match("/");
      try {
        return await refreshWithDeadline(cache, saved ? 1500 : 20_000);
      } catch {
        return saved ?? Response.error();
      }
    })());
    return;
  }
  if (url.pathname.startsWith("/assets/") || installFiles.includes(url.pathname)) {
    event.respondWith((async () => (await (await caches.open(CACHE)).match(request)) ?? fetch(request))());
  }
});

// Tapping an alert opens Quipu, or brings it to the front if it is already open.
self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    const open = windows.find((client) => new URL(client.url).origin === self.location.origin);
    if (open) return open.focus();
    return self.clients.openWindow("/");
  })());
});
