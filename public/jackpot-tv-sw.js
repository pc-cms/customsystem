/* global self */
// Move bookmarks held by a TV-only session off the old cached app route.
// The staff PWA keeps its normal manual update policy.
function isLegacyJackpotTv(pathname) {
  return /^\/jackpot-tv\/[a-f0-9-]{36}\/[a-z0-9-]{1,64}\/?$/.test(pathname);
}

function isNetworkJackpotTv(pathname) {
  return /^\/api\/jackpot-tv\/[a-f0-9-]{36}\/[a-z0-9-]{1,64}\/?$/.test(pathname);
}

function sameOriginWindows() {
  return self.clients.matchAll({ type: "window", includeUncontrolled: true })
    .then(clients => clients.filter(client => new URL(client.url).origin === self.location.origin));
}

self.addEventListener("install", event => {
  event.waitUntil((async () => {
    const windows = await sameOriginWindows();
    const paths = windows.map(client => new URL(client.url).pathname);
    if (paths.some(isLegacyJackpotTv) && paths.every(path => isLegacyJackpotTv(path) || isNetworkJackpotTv(path))) {
      await self.skipWaiting();
    }
  })());
});

self.addEventListener("activate", event => {
  event.waitUntil((async () => {
    for (const client of await sameOriginWindows()) {
      const url = new URL(client.url);
      if (!isLegacyJackpotTv(url.pathname)) continue;
      url.pathname = "/api" + url.pathname;
      // The navigation can wait for activation, so do not await it here.
      void client.navigate(url.href).catch(() => {});
    }
  })());
});
