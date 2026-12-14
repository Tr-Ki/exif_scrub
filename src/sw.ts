/**
 * ExifScrub Offline Service Worker (Static Build Assets Only)
 *
 * Security invariant:
 * - This is the ONLY file in src/ permitted to call caches.open (CONSTRAINTS EXC-001).
 * - Only static build shell files (HTML/manifest/icon/JS/CSS) from the same origin are ever cached.
 * - OCR lazy chunks (~5.7 MB) are NOT precached on install; they are cached lazily only after user activation.
 * - User files, blob:/data: URLs, and non-asset paths are NEVER cached.
 */

declare const __EXIF_SCRUB_CACHE_NAME__: string;
declare const __EXIF_SCRUB_PRECACHE__: readonly string[];

const sw = self as unknown as ServiceWorkerGlobalScope;

const SHELL_PATHS = new Set(['/', '/index.html', '/manifest.webmanifest', '/icon.svg', '/sw.js']);

function isStaticBuildAssetPath(pathname: string): boolean {
  if (SHELL_PATHS.has(pathname)) {
    return true;
  }
  return pathname.startsWith('/assets/') && /\.(?:js|css|svg)$/i.test(pathname);
}

function isSafeStaticResponse(url: URL, response: Response): boolean {
  if (!response.ok || response.type !== 'basic') {
    return false;
  }
  if (!isStaticBuildAssetPath(url.pathname)) {
    return false;
  }
  const ct = response.headers.get('content-type')?.toLowerCase() ?? '';
  // Never cache user media / raster image / PDF payloads even if a misconfigured server returned them
  if (ct.startsWith('image/') && !ct.includes('svg')) {
    return false;
  }
  if (ct.includes('application/pdf')) {
    return false;
  }
  return true;
}

sw.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(__EXIF_SCRUB_CACHE_NAME__);
      await cache.addAll([...__EXIF_SCRUB_PRECACHE__]);
      await sw.skipWaiting();
    })(),
  );
});

sw.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys();
      await Promise.all(
        keys
          .filter((key) => key !== __EXIF_SCRUB_CACHE_NAME__)
          .map((oldKey) => caches.delete(oldKey)),
      );
      await sw.clients.claim();
    })(),
  );
});

sw.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') {
    return;
  }

  let url: URL;
  try {
    url = new URL(req.url);
  } catch {
    return;
  }

  // Strictly ignore non-HTTP(S) schemes (blob:, data:) and cross-origin requests
  if (url.origin !== sw.location.origin) {
    return;
  }
  if (req.mode !== 'navigate' && !isStaticBuildAssetPath(url.pathname)) {
    return;
  }

  event.respondWith(
    (async () => {
      const cache = await caches.open(__EXIF_SCRUB_CACHE_NAME__);
      const cached =
        (await cache.match(req, { ignoreVary: true })) ??
        (await cache.match(url.pathname, { ignoreVary: true }));
      if (cached) {
        return cached;
      }

      if (req.mode === 'navigate') {
        try {
          const networkResp = await fetch(req);
          if (networkResp.ok && networkResp.type === 'basic') {
            await cache.put('/index.html', networkResp.clone());
          }
          return networkResp;
        } catch {
          const offlineShell =
            (await cache.match('/', { ignoreVary: true })) ??
            (await cache.match('/index.html', { ignoreVary: true }));
          if (offlineShell) {
            return offlineShell;
          }
          return new Response('ExifScrub đang ngoại tuyến và chưa kịp lưu bộ nhớ đệm trang.', {
            status: 503,
            headers: { 'content-type': 'text/plain; charset=utf-8' },
          });
        }
      }

      const networkResp = await fetch(req);
      if (isSafeStaticResponse(url, networkResp)) {
        await cache.put(url.pathname, networkResp.clone());
      }
      return networkResp;
    })(),
  );
});
