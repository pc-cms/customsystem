// Real CMS components and styles, synthetic CMS RPC responses, isolated browser.
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFile, readdir } from "node:fs/promises";
import { resolve } from "node:path";
import { build } from "esbuild";
import { chromium } from "@playwright/test";
import { framePresets, adFromPreset } from "../../src/features/jackpot-studio/renderer/presets.mjs";
import { newLayer, newScreen } from "../../src/features/jackpot-studio/renderer/model.mjs";
import { money } from "../../src/features/jackpot-studio/renderer/stage.mjs";
import { jackpotTvPath, decodeJackpotTicket } from "../../src/lib/jackpot-tv-path.ts";

const root = resolve(".");
const actualApi = resolve("src/features/jackpot-studio/api.ts");
const loader = {
  name: "test-studio-rpc",
  setup(plugin) {
    plugin.onResolve({ filter: /\/api$|^\.\/api$/ }, args => {
      if (args.path === "@/features/jackpot-studio/api" || resolve(args.resolveDir, args.path + ".ts") === actualApi) return { path: "studio-api", namespace: "synthetic" };
    });
    plugin.onLoad({ filter: /.*/, namespace: "synthetic" }, () => ({
      contents: "import {jackpotScreenTvPath} from './src/lib/jackpot-tv-path';export async function studioRpc(name,args,signal){const r=await fetch('/rpc/'+name,{method:'POST',body:JSON.stringify(args),signal});if(!r.ok)throw Error(await r.text());return r.json()} export const playerPath=row=>jackpotScreenTvPath(row.player_key,row.tv_name,location.hostname);export async function uploadMedia(_site,file){const r=await fetch('/upload',{method:'POST',body:file});if(!r.ok)throw Error(await r.text());return r.text()}",
      resolveDir: root,
    }));
    plugin.onResolve({ filter: /^@\/hooks\/use-business-day-closure$/ }, () => ({
      path: "business-day", namespace: "business",
    }));
    plugin.onLoad({ filter: /.*/, namespace: "business" }, () => ({
      contents: "export const useEffectiveBusinessDate=()=>({data:null})",
    }));
  },
};
const result = await build({
  stdin: {
    contents: [
      'import {createRoot} from "react-dom/client";',
      'import {Toaster} from "sonner";',
      'import {BrowserRouter,Routes,Route,Link} from "react-router-dom";',
      'import {StudioEditor} from "./src/features/jackpot-studio/Editor";',
      'import JackpotTV from "./src/pages/JackpotTV";',
      'import {JACKPOT_TV_ROUTE,LEGACY_JACKPOT_TV_ROUTE,SHORT_JACKPOT_TV_ROUTE} from "./src/lib/jackpot-tv-path";',
      'const home=<div className="qa-studio-shell grid h-screen overflow-hidden"><aside className="hidden border-r bg-sidebar p-4 md:block"><strong>PREMIER · ARUSHA</strong><div className="mt-8 text-primary">ANALYTICS</div><Link to="/jackpot-studio">Jackpot Studio</Link></aside><main className="min-w-0 overflow-y-auto"><div className="h-full p-4"><Routes><Route path="/" element={<p>Analytics</p>}/><Route path="/jackpot-studio" element={<StudioEditor site="qa" casino="Arusha QA"/>}/></Routes><Toaster/></div></main></div>;',
      'createRoot(document.getElementById("app")).render(<BrowserRouter><Routes><Route path={JACKPOT_TV_ROUTE} element={<JackpotTV/>}/><Route path={LEGACY_JACKPOT_TV_ROUTE} element={<JackpotTV/>}/><Route path={SHORT_JACKPOT_TV_ROUTE} element={<JackpotTV/>}/><Route path="*" element={home}/></Routes></BrowserRouter>);',
    ].join("\n"),
    resolveDir: root,
    loader: "tsx",
  },
  plugins: [loader],
  define: { "process.env.NODE_ENV": '"production"', "import.meta.env": JSON.stringify({MODE:"production",PROD:true,VITE_SUPABASE_URL:"https://qa.example.invalid",VITE_SUPABASE_PUBLISHABLE_KEY:"qa"}) },
  bundle: true, write: false, outdir: "dist", format: "esm", jsx: "automatic", logLevel: "warning",
});
const canvasCss = result.outputFiles.find(output => output.path.endsWith(".css")).text;
const appJs = result.outputFiles.find(output => output.path.endsWith(".js")).text;
const assetFiles = await readdir("dist/assets");
const cmsCss = await readFile("dist/assets/" + assetFiles.find(name => /^index-.*\.css$/.test(name)));
const long = "90071992547409919999";
const wholeAmount = /^900\s719\s925\s474\s099\s199$/u;
const updatedWhole = /^900\s719\s925\s474\s099\s200$/u;
assert.equal(money("628437459").replace(/\s/g," "), "6 284 374");
assert.equal(money("999"), "9");
assert.equal(money("99"), "0");
assert.equal(money(null), "—");
assert.match(money(long), wholeAmount);
async function checkCenteredAmount(number) {
  await number.waitFor();
  const position = await number.evaluate(node => {
    const text = document.createRange();
    text.selectNodeContents(node);
    const glyphs = text.getBoundingClientRect();
    const box = node.getBoundingClientRect();
    return Math.abs((glyphs.left + glyphs.right - box.left - box.right) / 2);
  });
  assert(position < 2, "Expected the amount to be horizontally centered");
}
const src = { id: "arusha-collector", namespace: "collector.normalized.v1", name: "Arusha collector", currency: "TZS",
  status: "connected", staleMs: 15000, enabled: true, adapter: "collector" };
const make = (width, height, count) => {
  const s = newScreen("Test " + width + " × " + height + " · " + count);
  Object.assign(s, { width, height });
  s.ads.items.push(adFromPreset("welcome"));
  s.layers = Array.from({length:count}, (_, i) => {
    const layer = newLayer("odometer", i);
    const vertical = width < height;
    return { ...layer, ...structuredClone(framePresets[0].style), name: "Grand " + (i + 1), title: "Premier Grand", x: vertical ? 40 : 35 + i * width / count,
      y: vertical ? 80 + i * height / count : height * .25,
      width: vertical ? width - 80 : width / count - 70, height: vertical ? height / count - 80 : height * .5,
      binding: { sourceId: src.id, namespace: src.namespace, jackpotId: "1066" }, guardZero: true };
  });
  return s;
};
const cases = [[1920,1080,1],[1920,1080,3],[1080,1920,5],[2000,500,1],[2500,500,3],[2000,500,3]];
const rows = cases.map(([w,h,n]) => {
  const draft = make(w,h,n);
  return { draft, slug: "screen-" + w + "-" + h + "-" + n, player_key: crypto.randomUUID(), revision: 1, published_revision: 1,
    updated_at: new Date().toISOString() };
});
Object.assign(rows[1].draft.layers[0],{numberAnimation:"roll",animationMs:1800});
Object.assign(rows[1].draft.layers[1],{numberAnimation:"smooth",animationMs:1800});
Object.assign(rows[1].draft.layers[2],{numberAnimation:"none"});
rows[3].draft.amountDecimals = 2; // Existing published layouts still render whole.
rows[4].draft.amountDecimals = 0;
delete rows[0].draft.layers[0].badges;
delete rows[0].draft.layers[0].frame;
const foreignBinding = { sourceId:"studio-mwanza-ace", namespace:"ace.raw.v1", jackpotId:"12" };
const contribution = make(1920,1080,1);
contribution.layers[0].binding = foreignBinding;
const mwz = {draft:contribution, slug:"shared-tv-jackpot-12", player_key:crypto.randomUUID(), revision:1, published_revision:1};
const mixed = make(1920,1080,2);
mixed.name = "Mixed broadcast test";
mixed.layers[1].binding = null;
mixed.layers[1].broadcast = { player:mwz.player_key, slug:mwz.slug, label:"Mwanza shared jackpot", binding:foreignBinding };
const main = {draft:mixed, slug:"mixed-screen", player_key:crypto.randomUUID(), revision:1, published_revision:1, updated_at:new Date().toISOString()};
rows.push(main);
const deletedRows = new Set();
const published = new Map([...rows,mwz].map(row => [row.player_key, row.draft]));
let fixtureAmount = long;
const typedFeed = (binding={sourceId:src.id,namespace:src.namespace,jackpotId:"1066"}) => ({ now: Date.now(), wins: [], sources: [{...src, id:binding.sourceId, namespace:binding.namespace, records:[{
  key: JSON.stringify([binding.sourceId, binding.namespace, binding.jackpotId]), amount: fixtureAmount, name: "Premier", jackpotId: binding.jackpotId,
  currency: "TZS", updatedAt: Date.now(), problem: null, lastGood: fixtureAmount, lastNonZero: fixtureAmount,
}]}] });
let foreignFeedGate;
let releaseForeignFeed;
let stalledPlayer;
let releaseStalledPlayer;
let releaseUpload;
const uploadGate = new Promise(resolve => { releaseUpload = resolve; });
let monitorUnavailable = false;
const musicUrl = "https://qa.example.invalid/test-audio.mp3";
const server = createServer(async (request, response) => {
  const url = new URL(request.url, "http://localhost");
  const pause = async (type, content, status=200) => { response.writeHead(status,{"Content-Type":type});response.end(content); };
  if (url.pathname === "/app.js") return pause("text/javascript",appJs);
  if (url.pathname === "/canvas.css") return pause("text/css",canvasCss);
  if (url.pathname === "/cms.css") return pause("text/css",cmsCss);
  if (url.pathname === "/upload") {
    request.resume();
    await uploadGate;
    return pause("text/plain", musicUrl);
  }
  if (url.pathname.startsWith("/jackpot-assets/")) {
    const name = url.pathname.split("/").at(-1);
    if (/^[a-z0-9-]+\.svg$/.test(name)) return pause("image/svg+xml",await readFile("public/jackpot-assets/" + name));
  }
  if (!url.pathname.startsWith("/rpc/")) return pause("text/html",'<html class="dark"><head><link rel="stylesheet" href="/cms.css"><link rel="stylesheet" href="/canvas.css"><style>@media(min-width:768px){.qa-studio-shell{grid-template-columns:13rem minmax(0,1fr)}}</style></head><body><div id="app"></div><script type="module" src="/app.js"></script></body></html>');
  const parts=[];for await(const part of request)parts.push(part);const args = JSON.parse(Buffer.concat(parts));
  let value;
  switch (url.pathname.split("/").at(-1)) {
    case "jp_native_list":
      if (monitorUnavailable) return pause("text/plain", "Temporarily unavailable", 503);
      value={screens:rows.filter(row=>!deletedRows.has(row.draft.id)),writable:true};break;
    case "jp_native_archived": value=rows.filter(row=>deletedRows.has(row.draft.id));break;
    case "jp_native_set_archived": {
      const row=rows.find(row=>row.draft.id===args.screen_id);
      if(!row||row.updated_at!==args.expected_updated_at)return pause("text/plain","Screen changed",409);
      if(args.target_archived)deletedRows.add(row.draft.id);
      else deletedRows.delete(row.draft.id);
      row.updated_at=new Date().toISOString();value=row;break;
    }
    case "jp_native_feed": value=typedFeed();break;
    case "jp_native_save": {
      let row=rows.find(row=>row.draft.id===args.scene.id);
      if(!row&&args.expected===0){
        row={draft:args.scene,slug:"copied-screen",player_key:crypto.randomUUID(),revision:0,
          published_revision:null,updated_at:new Date().toISOString()};
        rows.push(row);
      }
      if(!row||row.revision!==args.expected)return pause("text/plain","Revision mismatch",409);
      row.revision++;row.draft=args.scene;row.updated_at=new Date().toISOString();value=row;break;
    }
    case "jp_native_publish": {
      const row=rows.find(row=>row.draft.id===args.screen_id);
      row.published_revision=args.expected;published.set(row.player_key,row.draft);value=row;break;
    }
    case "jp_native_named_player":
    case "jp_native_player": {
      const row=[...rows,mwz].find(row=>!(deletedRows.has(row.draft.id) || !row.published_revision) &&
        (args.casino ? args.casino==="arusha" && args.name===row.tv_name
          : row.player_key===args.player && (args.slug===null || row.slug===args.slug)));
      if (row === mwz && foreignFeedGate) await foreignFeedGate;
      if (stalledPlayer && row === stalledPlayer) {
        stalledPlayer = null;
        await new Promise(resolve => { releaseStalledPlayer = resolve; });
      }
      value=row?{release:{revision:row.published_revision,screen:published.get(row.player_key)},feed:typedFeed(row===mwz?foreignBinding:undefined)}:null;break;
    }
    default: value=[];
  }
  return pause("application/json",JSON.stringify(value));
});
await new Promise(resolve => server.listen(0,"127.0.0.1",resolve));
const origin = "http://127.0.0.1:"+server.address().port;
const browser = await chromium.launch(process.env.CHROME_PATH
  ? { executablePath: process.env.CHROME_PATH }
  : { channel: "chrome" });
try {
  const page = await browser.newPage({viewport:{width:1600,height:950}});
  page.setDefaultTimeout(6500);
  const errors = [];
  page.on("pageerror", error=>{ errors.push(error.message); console.error(error.message); });
  await page.route("**/*",route=>new URL(route.request().url()).origin===origin?route.continue():route.abort());
  await page.goto(origin);
  await page.getByRole("link",{name:"Jackpot Studio"}).click().catch(async error => { console.log((await page.locator("body").innerText()).slice(0,200)); throw error; });
  await page.getByRole("heading",{name:"Jackpot Studio",exact:true}).waitFor();
  const screenRow = name => page.getByRole("listitem").filter({has:page.getByRole("heading",{name,exact:true})});
  const original = rows[0];
  original.tv_name = "main2";
  const originalName = original.draft.name;
  const activeCatalog = page.getByRole("region", {name:"Screen catalogue",exact:true});
  await activeCatalog.getByRole("heading", {name:originalName,exact:true}).waitFor();
  assert.equal(await activeCatalog.getByRole("listitem").count(),cases.length+1);
  assert.match(await screenRow(originalName).innerText(),/1920 × 1080/);
  assert.equal(await screenRow(originalName).getByText("Active",{exact:true}).count(),1);
  assert.doesNotMatch(await screenRow(originalName).innerText(),/\d+ jackpots?|Published ·/);
  const short = jackpotTvPath(original.player_key);
  assert.match(short,/^\/api\/tv\/[\w-]{22}$/);
  assert.equal(decodeJackpotTicket(short.split("/").at(-1)),original.player_key);
  assert.equal(decodeJackpotTicket("a".repeat(22)),null);
  assert.equal(await screenRow(originalName).getByRole("link", {name:"Open TV for " + originalName}).getAttribute("href"),short);
  await screenRow(originalName).getByRole("button",{name:"Duplicate",exact:true}).click();
  const copied = screenRow(originalName + " copy");
  await copied.getByText("Available after publishing",{exact:true}).waitFor();
  assert.equal(await copied.getByText("Disabled",{exact:true}).count(),1);
  const namedPage = await browser.newPage();
  const casinoOrigin = "https://arusha.casinosystem.app";
  await namedPage.route("**/*",async route=>{
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin !== casinoOrigin) return route.abort();
    const response = await fetch(new URL(url.pathname + url.search, origin),
      { method: request.method(), body: request.postDataBuffer() ?? undefined });
    await route.fulfill({
      status: response.status,
      contentType: response.headers.get("content-type") ?? "application/octet-stream",
      body: Buffer.from(await response.arrayBuffer()),
    }).catch(error=>{ if (!namedPage.isClosed()) throw error; });
  });
  await namedPage.goto(casinoOrigin+"/jackpot-studio");
  const namedLink = namedPage.getByRole("link",{name:"Open TV for "+originalName,exact:true});
  assert.equal(await namedLink.getAttribute("href"),"/api/tv/main2");
  await namedPage.goto(casinoOrigin+"/api/tv/main2");
  await namedPage.getByText("Premier Grand",{exact:true}).waitFor();
  await namedPage.getByText(wholeAmount).waitFor();
  await namedPage.close();
  const archivedTarget = rows[4], archivedName = archivedTarget.draft.name;
  const archivedShort = jackpotTvPath(archivedTarget.player_key);
  await screenRow(archivedName).getByRole("button",{name:"Delete",exact:true}).click();
  const deletion = page.getByRole("dialog",{name:"Delete screen?"});
  await deletion.getByText(/Cloud TV links will stop playing/).waitFor();
  await deletion.getByRole("button",{name:"Delete screen",exact:true}).click();
  await deletion.waitFor({state:"hidden"});
  assert.equal(await screenRow(archivedName).count(),0);
  const tv = await browser.newPage();
  for(const path of [archivedShort, "/jackpot-tv/"+archivedTarget.player_key+"/"+archivedTarget.slug]){
    await tv.goto(origin+path);
    await tv.getByText("Screen unavailable",{exact:true}).waitFor();
  }
  await page.getByRole("button",{name:"Deleted screens",exact:true}).click();
  await screenRow(archivedName).getByRole("button",{name:"Restore",exact:true}).click();
  await page.getByText("Screen restored",{exact:true}).waitFor();
  await page.getByRole("button",{name:"Active screens",exact:true}).click();
  assert.equal(await screenRow(archivedName).getByRole("link").getAttribute("href"),archivedShort);
  await tv.goto(origin+archivedShort);
  await tv.locator(".odometer-number").nth(2).waitFor();
  await tv.close();
  await screenRow(originalName).getByRole("button",{name:"Edit",exact:true}).click();
  console.log("PASS screen catalogue, draft duplication, reversible deletion, old and short TV links");
  const tools = page.getByRole("tablist", { name: "Editor tools" });
  const chooseTab = async name => {
    await tools.getByRole("tab", { name, exact: true }).click();
    await tools.getByRole("tab", { name, exact: true, selected: true }).waitFor();
  };
  await tools.getByRole("tab", { name: "Screen", exact: true }).press("ArrowRight");
  await page.getByRole("combobox", { name: "Selected layer", exact: true }).selectOption(rows[0].draft.layers[0].id);
  await chooseTab("Style");
  await page.getByRole("button", { name: "Style settings", exact: true }).click();
  const style = page.getByRole("dialog", { name: "Style settings" });
  const legacyMin = style.getByRole("textbox", { name: "MIN", exact: true });
  assert.equal(await legacyMin.inputValue(), "");
  await legacyMin.fill("123");
  assert.equal(await legacyMin.inputValue(), "123");
  await style.getByRole("button", { name: "Close", exact: true }).click();
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await chooseTab("Data");
  await page.getByRole("combobox", { name: "Data source", exact: true }).waitFor();
  await chooseTab("Motion");
  await page.getByRole("slider", { name: "Timeline", exact: true }).waitFor();
  await page.getByRole("button", { name: "Motion settings", exact: true }).click();
  const motion = page.getByRole("dialog", { name: "Motion settings" });
  await motion.getByRole("combobox", { name: "Motion type", exact: true }).waitFor();
  await motion.getByRole("button", { name: "Close", exact: true }).click();
  await chooseTab("Screen");
  const openScreenSettings = () => page.getByRole("button", { name: "Screen settings", exact: true }).click();
  await openScreenSettings();
  const screenName = page.getByLabel("Screen name", { exact: true });
  assert.equal(await screenName.evaluate(field => field.tagName), "TEXTAREA");
  await screenName.fill("TEST 05 · Arusha + Mwanza · Independent · Full HD · Premier · Local display");
  assert(await screenName.evaluate(field => field.scrollHeight <= field.clientHeight + 1));
  await screenName.fill("Arusha Jackpot QA");
  await page.getByRole("dialog", { name: "Screen settings" }).getByRole("button", { name: "Close", exact: true }).click();
  await page.getByRole("button", { name: "Background", exact: true }).click();
  await page.getByRole("dialog", { name: "Background" }).getByRole("combobox", { name: "Background type" }).waitFor();
  await page.getByRole("dialog", { name: "Background" }).getByRole("button", { name: "Close" }).click();
  const openScreens = () => page.getByRole("button", { name: "Choose screen", exact: true }).click();
  await openScreens();
  const search = page.getByRole("searchbox", { name: "Find a screen" });
  await search.fill("2500");
  await page.getByRole("button", { name: /Test 2500/ }).waitFor();
  assert.equal(await page.getByRole("button", { name: /Test 1080/ }).count(), 0);
  await search.fill("no-such-screen");
  await page.getByText("No screens match.", { exact: true }).waitFor();
  await page.getByRole("dialog", { name: "Screens" }).getByRole("button", { name: "Close", exact: true }).click();
  await chooseTab("Tools");
  await page.getByRole("button", { name: "Music and wins", exact: true }).click();
  const music = page.getByRole("dialog", { name: "Music and wins" });
  assert.equal(await music.getByRole("button", { name: "Upload file", exact: true }).count(), 1);
  await page.locator('input[aria-label="Upload Music URL"]').setInputFiles({
    name: "test-audio.mp3", mimeType: "audio/mpeg", buffer: Buffer.from("fixture"),
  });
  await page.getByText("Working…", { exact: true }).waitFor();
  assert.equal(await page.locator('button[aria-label="Choose screen"]').isDisabled(), true);
  assert.equal(await page.locator("button").filter({hasText:/^Publish$/}).isDisabled(), true);
  releaseUpload();
  await page.locator('input[value="' + musicUrl + '"]').waitFor();
  assert.equal(await page.getByLabel("Music URL", { exact: true }).inputValue(), musicUrl);
  await music.getByRole("button", { name: "Close", exact: true }).click();
  console.log("PASS keyboard tabs, legacy properties, screen search, and upload stays on its originating draft");
  const canvas = await page.locator(".jp-canvas .stage").first().boundingBox();
  assert(canvas && Math.abs(canvas.width / canvas.height - 16 / 9) < 0.025);
  await chooseTab("Screen");
  assert.match(await page.locator(".odometer-number").first().getAttribute("aria-label"), wholeAmount);
  assert.equal(await page.getByRole("combobox", { name: /^Decimal places/ }).count(),0);
  await page.getByRole("combobox", { name: /^Amount alignment/ }).selectOption("center");
  const editorNumber = page.locator(".odometer-number").first();
  assert.match(await editorNumber.innerText(), wholeAmount);
  await checkCenteredAmount(editorNumber);
  await page.getByRole("button",{name:"Preview",exact:true}).click();
  const previewNumber = page.getByRole("dialog",{name:"Screen preview"}).locator(".odometer-number");
  assert.match(await previewNumber.innerText(), wholeAmount);
  await checkCenteredAmount(previewNumber);
  await page.getByRole("button",{name:"Close",exact:true}).click();
  await page.getByRole("button",{name:"Save",exact:true}).click();
  await page.getByText("Draft saved",{exact:true}).waitFor();
  await page.getByText("Saved draft · TV v1", { exact: true }).waitFor();
  assert.equal(published.get(rows[0].player_key).name,"Test 1920 × 1080 · 1");
  assert.equal(published.get(rows[0].player_key).amountDecimals,undefined);
  await page.getByRole("button",{name:"Publish",exact:true}).click();
  await page.getByRole("button",{name:"Publish screen",exact:true}).click();
  await page.getByText("Screen published",{exact:true}).waitFor();
  assert.equal(published.get(rows[0].player_key).name,"Arusha Jackpot QA");
  monitorUnavailable = true;
  await chooseTab("Tools");
  await page.getByRole("button",{name:"Monitoring",exact:true}).click();
  const monitor = page.getByRole("dialog",{name:"Jackpot monitoring"});
  await monitor.getByText("Published screens could not be refreshed.", { exact: false }).waitFor();
  assert.equal(await monitor.getByText("No published screens.", { exact: true }).count(), 0);
  monitorUnavailable = false;
  await monitor.getByRole("link", { name: "Arusha Jackpot QA", exact: true }).waitFor({timeout:12000});
  await monitor.getByText("Arusha collector",{exact:true}).waitFor();
  await page.getByRole("button",{name:"Close",exact:true}).click();
  assert.equal(await page.locator("iframe").count(),0);
  assert.equal(page.url(),origin+"/jackpot-studio");
  await page.getByRole("dialog").waitFor({state:"hidden"});
  await page.locator("[data-state=closed].fixed").first().waitFor({state:"hidden"});
  await page.setViewportSize({width:1366,height:768});
  await chooseTab("Screen");
  await page.waitForFunction(() => {
    const stage = document.querySelector(".jp-canvas .stage").getBoundingClientRect();
    return stage.top >= 0 && stage.bottom < innerHeight && Math.abs(stage.width / stage.height - 16 / 9) < .025;
  }).catch(async error => {
    console.log(await page.locator(".jp-canvas").evaluate(node => ({
      viewport: innerHeight, canvas: node.getBoundingClientRect().toJSON(),
      stage: node.querySelector(".stage").getBoundingClientRect().toJSON(),
      tabs: [...document.querySelectorAll('[role="tabpanel"]')].map(panel => [panel.hidden, panel.clientHeight]),
    })));
    throw error;
  });
  for (const name of ["Screen", "Layers", "Data", "Style", "Motion", "Tools"]) {
    await chooseTab(name);
    const inside = await page.locator('[aria-label="Canvas workspace"]').evaluate(node => {
      const scrollable = [...node.closest("section").parentElement.querySelectorAll("*")].some(item =>
        item.clientHeight > 0 && item.scrollHeight - item.clientHeight > 2 &&
        ["auto", "scroll"].includes(getComputedStyle(item).overflowY));
      const main = node.closest("main");
      return !scrollable && main.scrollHeight <= main.clientHeight + 2 && document.body.scrollWidth <= document.body.clientWidth;
    });
    assert(inside, name + " fits without a nested scrollbar");
  }
  await chooseTab("Screen");
  console.log("PASS canvas fits at 1366×768 and all ribbon tabs avoid nested scrolling");
  await page.screenshot({animations:"disabled", path:"../../outputs/Studio-Native-CMS-QA.png"});
  await page.setViewportSize({width:480,height:800});
  assert(await page.locator("main").evaluate(main => main.scrollWidth <= main.clientWidth));
  await tools.getByRole("tab", { name: "Motion", exact: true }).waitFor();
  for(const [index,[width,height,count]] of cases.entries()){
    const row = rows[index];
    await page.setViewportSize({width,height});
    await page.goto(origin+"/api/jackpot-tv/"+row.player_key+"/"+row.slug);
    await page.locator(".odometer-number[aria-label$='199']").first().waitFor();
    const measurements = await page.locator(".odometer-number").evaluateAll(nodes=>nodes.map(node=>{
      const range=document.createRange();range.selectNodeContents(node);
      return {text:node.getAttribute("aria-label"),width:range.getBoundingClientRect().width,box:node.getBoundingClientRect().width};
    }));
    assert.equal(measurements.length,count);
    for(const m of measurements){
      assert.match(m.text, wholeAmount);
      assert.ok(m.width <= m.box+2, JSON.stringify(m));
    }
    assert.equal(await page.locator(".odometer-status:visible").count(),0);
    if (index === 0) await checkCenteredAmount(page.locator(".odometer-number"));
    console.log("PASS clean TV and long amount",width,height,count);
  }
  await page.setViewportSize({width:1600,height:900});
  const checkWhole = async (numbers, count) => {
    await numbers.nth(count-1).waitFor();
    assert.equal(await numbers.count(),count);
    for (const label of await numbers.evaluateAll(nodes=>nodes.map(n=>n.getAttribute("aria-label"))))
      assert.match(label,wholeAmount);
  };
  for (const index of [1,3,5]) {
    await page.goto(origin + "/jackpot-studio");
    await screenRow(rows[index].draft.name).getByRole("button",{name:"Edit",exact:true}).click();
    const count = cases[index][2];
    await checkWhole(page.locator(".odometer-number"),count);
    await page.getByRole("button",{name:"Preview",exact:true}).click();
    await checkWhole(page.getByRole("dialog",{name:"Screen preview"}).locator(".odometer-number"),count);
    await page.getByRole("button",{name:"Close",exact:true}).click();
  }
  console.log("PASS editor and preview in 16:9 and 4:1 with one and three jackpots");

  const animated = rows[1];
  await page.goto(origin + "/api/jackpot-tv/" + animated.player_key + "/" + animated.slug);
  const animatedNumbers = page.locator(".odometer-number");
  await checkWhole(animatedNumbers,3);
  fixtureAmount = "90071992547409920017";
  await animatedNumbers.first().locator(".digit-reel .digit-strip").first().waitFor();
  assert.match(await animatedNumbers.nth(1).innerText(), /^\d+(?:\s\d{3})+$/u);
  await page.getByText(updatedWhole,{exact:true}).last().waitFor();
  await page.waitForFunction(() => {
    const smooth = document.querySelectorAll(".odometer-number")[1];
    return smooth?.textContent?.endsWith("200");
  });
  assert.match(await animatedNumbers.nth(1).innerText(),updatedWhole);
  assert.match(await animatedNumbers.nth(2).innerText(),updatedWhole);
  fixtureAmount = long;
  console.log("PASS rolling, smooth and instant TV transitions use whole TZS across a unit boundary");

  foreignFeedGate = new Promise(resolve => { releaseForeignFeed = resolve; });
  await page.goto(origin + "/jackpot-studio");
  await screenRow("Mixed broadcast test").getByRole("button",{name:"Edit",exact:true}).click();
  await page.getByRole("button", { name: "Preview", exact: true }).click();
  const preview = page.getByRole("dialog", { name: "Screen preview" });
  await preview.getByText("Loading shared jackpot data…", { exact: true }).waitFor();
  assert.equal(await preview.locator(".odometer-number").count(), 0);
  await preview.getByRole("button", { name: "Close", exact: true }).click();
  await page.getByRole("button", { name: "Publish", exact: true }).click();
  await page.getByText("Checking shared jackpot data…", { exact: true }).waitFor();
  assert.equal(await page.getByRole("button", { name: "Publish screen", exact: true }).isDisabled(), true);
  releaseForeignFeed();
  await page.getByText("Checking shared jackpot data…", { exact: true }).waitFor({state:"hidden"});
  foreignFeedGate = new Promise(resolve => { releaseForeignFeed = resolve; });
  await page.goto(origin + "/jackpot-tv/" + main.player_key + "/" + main.slug);
  await page.getByText("Loading jackpots…", { exact: true }).waitFor();
  assert.equal(await page.locator(".odometer-number").count(), 0);
  releaseForeignFeed();
  await page.locator(".odometer-number[aria-label$='199']").nth(1).waitFor();
  assert.equal(await page.locator(".odometer-number[aria-label$='199']").count(),2);
  assert.equal(await page.locator("iframe").count(),0);
  console.log("PASS mixed TV renders only its local jackpot and the single shared Mwanza projection");
  stalledPlayer = rows[0];
  await page.goto(origin + "/api/jackpot-tv/" + stalledPlayer.player_key + "/" + stalledPlayer.slug);
  await page.getByText("Connecting to screen…", { exact: true }).waitFor({ timeout: 10000 });
  releaseStalledPlayer();
  await page.locator(".odometer-number[aria-label$='199']").waitFor();
  console.log("PASS direct TV recovers from a stalled initial response");
  assert.deepEqual(errors,[]);
  console.log("PASS CMS page, draft, preview, publish, monitor, clean TV");
} finally {
  releaseUpload?.();
  releaseForeignFeed?.();
  releaseStalledPlayer?.();
  await browser.close();
  server.close();
}
