/* global self */
// Recover TVs still controlled by an older CMS worker. Staff keeps its manual
// update policy when a CMS page is open in the same browser profile.
function isLegacyJackpotTv(pathname) {
  return /^\/jackpot-tv\/[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}\/[a-z0-9-]{1,64}\/?$/.test(pathname);
}

function sameOriginWindows() {
  return self.clients.matchAll({ type: "window", includeUncontrolled: true })
    .then(clients => clients.filter(client => new URL(client.url).origin === self.location.origin));
}

self.addEventListener("install", event => {
  event.waitUntil((async () => {
    // An update can start before the new TV document appears in clients.matchAll.
    for (const delay of [0, 250, 750]) {
      if (delay) await new Promise(resolve => setTimeout(resolve, delay));
      const paths = (await sameOriginWindows()).map(client => new URL(client.url).pathname);
      if (paths.some(path => !isLegacyJackpotTv(path) && !/^\/api\/(?:jackpot-tv|tv)\//.test(path))) return;
      if (paths.some(isLegacyJackpotTv)) {
        await self.skipWaiting();
        return;
      }
    }
  })());
});

self.addEventListener("activate", event => {
  event.waitUntil((async () => {
    for (const client of await sameOriginWindows()) {
      if (!isLegacyJackpotTv(new URL(client.url).pathname)) continue;
      // The new worker fetches this URL from the network. Awaiting navigate
      // inside activate would block the navigation itself from completing.
      void client.navigate(client.url).catch(() => {});
    }
  })());
});
