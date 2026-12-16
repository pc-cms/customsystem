// Run after the Vite build from the CMS root: node tests/jackpot-studio/tv-cache.mjs
import assert from "node:assert/strict";
import { once } from "node:events";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { resolve } from "node:path";
import { chromium, expect } from "@playwright/test";

const legacy = "/jackpot-tv/84614404-9d33-4cf2-8bcb-780992a6bb52/test-05";
const canonical = "/api" + legacy;
const updateScript = await readFile("dist/sw.js", "utf8");
const workerFiles = new Set([
  ...Array.from(updateScript.matchAll(/"?url"?\s*:\s*"([^"]+)"/g), match => match[1]),
  ...Array.from(updateScript.matchAll(/["']\.\/(workbox-[\w-]+)["']/g), match => match[1] + ".js"),
  "jackpot-tv-sw.js",
]);
assert(updateScript.includes("/jackpot-tv-sw.js"), "Build CMS with the TV migration worker enabled");
assert(workerFiles.has("index.html"), "The built worker has an app-shell precache manifest");

const boot = `<script>
  navigator.serviceWorker.register('/sw.js').then(reg => {
    const check = () => reg.update().catch(() => {});
    check();
    setInterval(check, 1000);
  });
</script>`;
const arusha = '<output id="arusha">9 876 543 210,25</output>';
const mwanza = '<output id="mwanza">7 654 321 098,75</output>';
const staffShell = '<label>Working note <input aria-label="Working note"></label>' + boot;
const staleShell = arusha + staffShell;
const oldWorker = `
  self.addEventListener("install", event => event.waitUntil((async () => {
    const cache = await caches.open("old-cms-shell");
    await cache.add("/cached-index.html");
    await self.skipWaiting();
  })()));
  self.addEventListener("activate", event => event.waitUntil(self.clients.claim()));
  self.addEventListener("fetch", event => {
    const url = new URL(event.request.url);
    if (event.request.mode === "navigate" && !url.pathname.startsWith("/api/")) {
      event.respondWith(caches.match("/cached-index.html"));
    }
  });
`;

let modern = false;
let legacyNetworkVisits = 0;
const server = createServer(async (req, res) => {
  const pathname = new URL(req.url, "http://localhost").pathname;
  res.setHeader("Cache-Control", "no-store");
  if (pathname === "/sw.js") {
    res.setHeader("Content-Type", "text/javascript");
    res.end(modern ? updateScript : oldWorker);
    return;
  }
  const asset = pathname.slice(1);
  if (modern && workerFiles.has(asset)) {
    try {
      res.setHeader("Content-Type", asset.endsWith(".js") ? "text/javascript" : "application/octet-stream");
      res.end(await readFile(resolve("dist", asset)));
    } catch {
      res.writeHead(404).end();
    }
    return;
  }
  res.setHeader("Content-Type", "text/html");
  if (pathname === "/cached-index.html") res.end(staleShell);
  else if (pathname === canonical || (modern && pathname === legacy)) {
    if (pathname === legacy) legacyNetworkVisits++;
    res.end(arusha + mwanza);
  } else if (pathname === legacy) res.end(arusha + boot);
  else res.end(staffShell);
});
server.listen(0, "127.0.0.1");
await once(server, "listening");
const origin = "http://127.0.0.1:" + server.address().port;
const browser = await chromium.launch({ channel: "chrome" });
try {
  const tvOnly = await browser.newContext();
  const television = await tvOnly.newPage();
  await television.goto(origin + legacy);
  await television.waitForFunction(() => !!navigator.serviceWorker.controller);
  await expect(television.locator("#arusha")).toHaveText("9 876 543 210,25");
  await expect(television.locator("#mwanza")).toHaveCount(0);

  modern = true;
  // Open the original bookmark in the same old profile. The TV already open
  // at this URL must migrate on its own as well.
  const bookmarked = await tvOnly.newPage();
  await bookmarked.goto(origin + legacy);
  for (const page of [bookmarked, television]) {
    await expect(page.locator("#mwanza")).toHaveText("7 654 321 098,75", { timeout: 20000 });
    await expect(page.locator("output")).toHaveCount(2);
    await expect(page).toHaveURL(origin + legacy);
  }
  assert(legacyNetworkVisits >= 2, "Both legacy pages reached the live HTML");
  await tvOnly.close();

  modern = false;
  const mixed = await browser.newContext();
  const staff = await mixed.newPage();
  await staff.goto(origin + "/jackpot-studio");
  await staff.waitForFunction(() => !!navigator.serviceWorker.controller);
  await staff.getByRole("textbox").fill("unsaved work");
  modern = true;
  const direct = await mixed.newPage();
  await direct.goto(origin + canonical);
  await expect(direct.locator("#mwanza")).toHaveText("7 654 321 098,75");
  await expect(direct.locator("output")).toHaveCount(2);
  await staff.waitForFunction(async () => !!(await navigator.serviceWorker.getRegistration())?.waiting);
  await expect(staff.getByRole("textbox")).toHaveValue("unsaved work");
  assert.equal(staff.url(), origin + "/jackpot-studio");
  console.log("Original bookmark and already-open TV migrated with their old cache. Staff draft stayed intact.");
} finally {
  await browser.close();
  server.close();
}
