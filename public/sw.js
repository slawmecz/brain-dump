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

// The version that ran until now keeps its files one version longer: a window still open on it
// may yet need one, such as the modern look, which is fetched only when needed. Older ones go.
const RUNNING = "notatki-running";

// A page opened before the first version was ready is taken over even if tidying up fails.
self.addEventListener("activate", (event) => {
  event.waitUntil(tidyUp().finally(() => self.clients.claim()));
});

async function tidyUp() {
  // Caches keep the order they were made in. Only those made before this version's own are
  // looked at: a newer version may be downloading its files into one made after it.
  const all = await caches.keys();
  const at = all.indexOf(CACHE);
  const names = (at < 0 ? [] : all.slice(0, at)).filter((n) => n !== RUNNING);
  const running = await caches.open(RUNNING);
  const noted = await running.match("/version");
  await running.put("/version", new Response(CACHE));
  // The first time, no version was noted: all are kept, and the next version tidies up.
  if (noted) {
    const before = await noted.text();
    await Promise.all(names.filter((n) => n !== before).map((n) => caches.delete(n)));
  }
  // Versions before this one deleted every cache but their own, also one still being filled:
  // a version started while this one was downloading may have taken its files.
  const own = await caches.open(CACHE);
  if (!(await own.match("/"))) {
    await own.addAll(FILES.map((url) => new Request(url, { cache: "reload" })));
  }
}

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
  } else if (url.pathname.startsWith("/assets/")) {
    // A file of the version before, for a window still open on it.
    event.respondWith(caches.match(url.pathname).then((cached) => cached ?? fetch(request)));
  } else if (request.mode === "navigate" && !PAGES.includes(url.pathname)) {
    // Every address in the app shows index.html. It opens from the cache at once, even on slow
    // Wi-Fi, and the notes sync after that.
    event.respondWith(fromCache("/", request));
  }
});

function fromCache(url, request) {
  return caches.match(url, { cacheName: CACHE }).then((cached) => cached ?? fetch(request));
}
