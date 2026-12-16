// Run with node tests/jackpot-studio/tv-cache.mjs from the CMS root.
import assert from "node:assert/strict";
import { once } from "node:events";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { chromium, expect } from "@playwright/test";

const legacy = "/jackpot-tv/84614404-9d33-4cf2-8bcb-780992a6bb52/test-05";
const canonical = "/api" + legacy;
const updateScript = await readFile("public/jackpot-tv-sw.js", "utf8");
const boot = "<script>navigator.serviceWorker.register('/sw.js').then(reg => reg.update()).catch(() => {});</script>";
const arusha = '<output id="arusha">9 876 543 210,25</output>';
const mwanza = '<output id="mwanza">7 654 321 098,75</output>';
const staleShell = arusha + boot;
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
const server = createServer((req, res) => {
  const pathname = new URL(req.url, "http://localhost").pathname;
  res.setHeader("Cache-Control", "no-store");
  if (pathname === "/sw.js") {
    res.setHeader("Content-Type", "text/javascript");
    res.end(modern
      ? updateScript + '\nself.addEventListener("activate", event => event.waitUntil(self.clients.claim()));'
      : oldWorker);
    return;
  }
  res.setHeader("Content-Type", "text/html");
  if (pathname === canonical) res.end(arusha + mwanza);
  else if (pathname === legacy || pathname === "/cached-index.html") res.end(staleShell);
  else res.end('<label>Working note <input aria-label="Working note"></label>' + boot);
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
  // An ordinary visit to an existing bookmark after a release. Old cache stays.
  await television.goto(origin + legacy + "?tv=5#amount");
  await expect(television).toHaveURL(origin + canonical + "?tv=5#amount", { timeout: 12000 });
  await expect(television.locator("output")).toHaveCount(2);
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
  await expect(staff.getByRole("textbox")).toHaveValue("unsaved work");
  assert.equal(staff.url(), origin + "/jackpot-studio");
  console.log("TV-only legacy cache migrated. Canonical TV bypassed an old staff cache.");
} finally {
  await browser.close();
  server.close();
}
