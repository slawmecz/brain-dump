// The build writes the version and the list of files into dist/sw.js (see src/precache.ts).
const VERSION = "%VERSION%";
const FILES = ["%FILES%"];
const CACHE = `notatki-${VERSION}`;
// Pages of their own, which always come from the server: the privacy pages, and the page a
// share link opens.
const PAGES = ["/privacy", "/prywatnosc", "/share"];

// No skipWaiting() on its own: a new version waits until every window of the app is closed. A
// page that is still open needs the files it started with, and after an update the server has
// only new ones. "Refresh" starts it at once, and every window of the app then opens again.
// "Quiet" comes from a window that can open again unseen: then only if it is the app's only one.
self.addEventListener("install", (event) => {
  const requests = FILES.map((url) => new Request(url, { cache: "reload" }));
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(requests)));
});

self.addEventListener("message", (event) => {
  if (event.data === "refresh") self.skipWaiting();
  if (event.data === "quiet") {
    const alone = self.clients
      .matchAll({ type: "window", includeUncontrolled: true })
      .then((windows) => {
        if (windows.length === 1 && windows[0].id === event.source?.id) return self.skipWaiting();
      });
    event.waitUntil(alone);
  }
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((names) => Promise.all(names.filter((n) => n !== CACHE).map((n) => caches.delete(n))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (event) => {
  const { request } = event;
  const url = new URL(request.url);
  // The API, Google's sign-in and any other site always go to the network.
  if (
    request.method !== "GET" ||
    url.origin !== self.location.origin ||
    url.pathname.startsWith("/api/")
  ) {
    return;
  }
  if (FILES.includes(url.pathname)) {
    event.respondWith(fromCache(url.pathname, request));
  } else if (request.mode === "navigate" && !PAGES.includes(url.pathname)) {
    // Every address in the app shows index.html. It opens from the cache at once, even on slow
    // Wi-Fi, and the notes sync after that.
    event.respondWith(fromCache("/", request));
  }
});

function fromCache(url, request) {
  return caches.match(url, { cacheName: CACHE }).then((cached) => cached ?? fetch(request));
}
