// Real CMS components and styles, synthetic CMS RPC responses, isolated browser.
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFile, readdir } from "node:fs/promises";
import { resolve } from "node:path";
import { build } from "esbuild";
import { chromium } from "@playwright/test";
import { framePresets, adFromPreset } from "../../src/features/jackpot-studio/renderer/presets.mjs";
import { newLayer, newScreen } from "../../src/features/jackpot-studio/renderer/model.mjs";

const root = resolve(".");
const actualApi = resolve("src/features/jackpot-studio/api.ts");
const loader = {
  name: "test-studio-rpc",
  setup(plugin) {
    plugin.onResolve({ filter: /\/api$|^\.\/api$/ }, args => {
      if (args.path === "@/features/jackpot-studio/api" || resolve(args.resolveDir, args.path + ".ts") === actualApi) return { path: "studio-api", namespace: "synthetic" };
    });
    plugin.onLoad({ filter: /.*/, namespace: "synthetic" }, () => ({
      contents: "export async function studioRpc(name,args,signal){const r=await fetch('/rpc/'+name,{method:'POST',body:JSON.stringify(args),signal});if(!r.ok)throw Error(await r.text());return r.json()} export const playerPath=row=>'/api/jackpot-tv/'+row.player_key+'/'+row.slug;export async function uploadMedia(_site,file){const r=await fetch('/upload',{method:'POST',body:file});if(!r.ok)throw Error(await r.text());return r.text()}",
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
      'import {JACKPOT_TV_ROUTE,LEGACY_JACKPOT_TV_ROUTE} from "./src/lib/jackpot-tv-path";',
      'const home=<div style={{display:"grid",gridTemplateColumns:"13rem minmax(0,1fr)",minHeight:"100vh"}}><aside className="border-r bg-sidebar p-4"><strong>PREMIER · ARUSHA</strong><div className="mt-8 text-primary">ANALYTICS</div><Link to="/jackpot-studio">Jackpot Studio</Link></aside><section className="min-w-0 p-4"><Routes><Route path="/" element={<p>Analytics</p>}/><Route path="/jackpot-studio" element={<StudioEditor site="qa" casino="Arusha QA"/>}/></Routes><Toaster/></section></div>;',
      'createRoot(document.getElementById("app")).render(<BrowserRouter><Routes><Route path={JACKPOT_TV_ROUTE} element={<JackpotTV/>}/><Route path={LEGACY_JACKPOT_TV_ROUTE} element={<JackpotTV/>}/><Route path="*" element={home}/></Routes></BrowserRouter>);',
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
const wholeAmount = /^900.719.925.474.099.199$/u;
const decimalAmount = /^900.719.925.474.099.199,99$/u;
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
const cases = [[1920,1080,1],[1920,1080,3],[1080,1920,5],[2000,500,1],[2500,500,3]];
const rows = cases.map(([w,h,n]) => {
  const draft = make(w,h,n);
  return { draft, slug: "screen-" + w + "-" + h + "-" + n, player_key: crypto.randomUUID(), revision: 1, published_revision: 1,
    updated_at: new Date().toISOString() };
});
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
const main = {draft:mixed, slug:"mixed-screen", player_key:crypto.randomUUID(), revision:1, published_revision:1};
rows.push(main);
const published = new Map([...rows,mwz].map(row => [row.player_key, row.draft]));
const typedFeed = (binding={sourceId:src.id,namespace:src.namespace,jackpotId:"1066"}) => ({ now: Date.now(), wins: [], sources: [{...src, id:binding.sourceId, namespace:binding.namespace, records:[{
  key: JSON.stringify([binding.sourceId, binding.namespace, binding.jackpotId]), amount: long, name: "Premier", jackpotId: binding.jackpotId,
  currency: "TZS", updatedAt: Date.now(), problem: null, lastGood: long, lastNonZero: long,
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
  if (!url.pathname.startsWith("/rpc/")) return pause("text/html",'<html class="dark"><head><link rel="stylesheet" href="/cms.css"><link rel="stylesheet" href="/canvas.css"></head><body><div id="app"></div><script type="module" src="/app.js"></script></body></html>');
  const parts=[];for await(const part of request)parts.push(part);const args = JSON.parse(Buffer.concat(parts));
  let value;
  switch (url.pathname.split("/").at(-1)) {
    case "jp_native_list":
      if (monitorUnavailable) return pause("text/plain", "Temporarily unavailable", 503);
      value={screens:rows,writable:true};break;
    case "jp_native_feed": value=typedFeed();break;
    case "jp_native_save": {
      const row=rows.find(row=>row.draft.id===args.scene.id);
      if(!row||row.revision!==args.expected)return pause("text/plain","Revision mismatch",409);
      row.revision++;row.draft=args.scene;value=row;break;
    }
    case "jp_native_publish": {
      const row=rows.find(row=>row.draft.id===args.screen_id);
      row.published_revision=args.expected;published.set(row.player_key,row.draft);value=row;break;
    }
    case "jp_native_player": {
      const row=[...rows,mwz].find(row=>row.player_key===args.player&&row.slug===args.slug);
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
const browser = await chromium.launch({ channel:"chrome" });
try {
  const page = await browser.newPage({viewport:{width:1600,height:950}});
  page.setDefaultTimeout(6500);
  const errors = [];
  page.on("pageerror", error=>{ errors.push(error.message); console.error(error.message); });
  await page.route("**/*",route=>new URL(route.request().url()).origin===origin?route.continue():route.abort());
  await page.goto(origin);
  await page.getByRole("link",{name:"Jackpot Studio"}).click().catch(async error => { console.log((await page.locator("body").innerText()).slice(0,200)); throw error; });
  await page.getByRole("heading",{name:"Jackpot Studio",exact:true}).waitFor();
  const screenName = page.getByLabel("Screen name", { exact: true });
  assert.equal(await screenName.evaluate(field => field.tagName), "TEXTAREA");
  await page.getByRole("button", { name: "Grand 1", exact: true }).click();
  const legacyMin = page.getByRole("textbox", { name: "MIN", exact: true });
  assert.equal(await legacyMin.inputValue(), "");
  await legacyMin.fill("123");
  assert.equal(await legacyMin.inputValue(), "123");
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await page.getByRole("button", { name: "Screen and background", exact: true }).click();
  await screenName.fill("TEST 05 · Arusha + Mwanza · Independent · Full HD · Premier · Local display");
  assert(await screenName.evaluate(field => field.scrollHeight <= field.clientHeight + 1));
  assert.equal(await page.getByRole("button", { name: "Upload file", exact: true }).count(), 1);
  const search = page.getByRole("searchbox", { name: "Find a screen" });
  await search.fill("2500");
  await page.getByRole("button", { name: /Test 2500/ }).waitFor();
  assert.equal(await page.getByRole("button", { name: /Test 1080/ }).count(), 0);
  await search.fill("no-such-screen");
  await page.getByText("No screens match.", { exact: true }).waitFor();
  await search.clear();
  await page.locator('input[aria-label="Upload Music URL"]').setInputFiles({
    name: "test-audio.mp3", mimeType: "audio/mpeg", buffer: Buffer.from("fixture"),
  });
  await page.getByText("Working…", { exact: true }).waitFor();
  assert.equal(await page.getByRole("button", { name: /Test 2500/ }).isDisabled(), true);
  assert.equal(await page.getByRole("button", { name: "Publish", exact: true }).isDisabled(), true);
  releaseUpload();
  await page.locator('input[value="' + musicUrl + '"]').waitFor();
  assert.equal(await page.getByLabel("Music URL", { exact: true }).inputValue(), musicUrl);
  console.log("PASS screen search and upload stays on its originating draft");
  const canvas = await page.locator(".jp-canvas").first().boundingBox();
  assert(canvas && Math.abs(canvas.width / canvas.height - 16 / 9) < 0.025);
  await page.getByLabel("Screen name",{exact:true}).fill("Arusha Jackpot QA");
  assert.match(await page.locator(".odometer-number").first().getAttribute("aria-label"), decimalAmount);
  await page.getByRole("combobox", { name: /^Decimal places/ }).selectOption("0");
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
  assert(await page.locator("body").evaluate(body => body.scrollWidth <= body.clientWidth));
  const compactCanvas = await page.locator(".jp-canvas").first().boundingBox();
  assert(compactCanvas && Math.abs(compactCanvas.width / compactCanvas.height - 16 / 9) < 0.025);
  await page.setViewportSize({width:1600,height:950});
  await page.screenshot({animations:"disabled", path:"../../outputs/Studio-Native-CMS-QA.png"});
  for(const [index,[width,height,count]] of cases.entries()){
    const row = rows[index];
    await page.setViewportSize({width,height});
    await page.goto(origin+"/api/jackpot-tv/"+row.player_key+"/"+row.slug);
    await page.locator(index === 0 ? ".odometer-number[aria-label$='199']" : '.odometer-number[aria-label$=",99"]').first().waitFor();
    const measurements = await page.locator(".odometer-number").evaluateAll(nodes=>nodes.map(node=>{
      const range=document.createRange();range.selectNodeContents(node);
      return {text:node.getAttribute("aria-label"),width:range.getBoundingClientRect().width,box:node.getBoundingClientRect().width};
    }));
    assert.equal(measurements.length,count);
    for(const m of measurements){
      assert.match(m.text, index === 0 ? wholeAmount : decimalAmount);
      assert.ok(m.width <= m.box+2, JSON.stringify(m));
    }
    assert.equal(await page.locator(".odometer-status:visible").count(),0);
    if (index === 0) await checkCenteredAmount(page.locator(".odometer-number"));
    console.log("PASS clean TV and long amount",width,height,count);
  }
  await page.setViewportSize({width:1600,height:900});
  foreignFeedGate = new Promise(resolve => { releaseForeignFeed = resolve; });
  await page.goto(origin + "/jackpot-studio");
  await page.getByRole("button", { name: /Mixed broadcast test/ }).click();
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
  await page.locator('.odometer-number[aria-label$=",99"]').nth(1).waitFor();
  assert.equal(await page.locator('.odometer-number[aria-label$=",99"]').count(),2);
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
