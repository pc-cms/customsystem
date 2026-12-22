import assert from "node:assert/strict";
import { createServer } from "node:http";
import { test } from "node:test";
import { forward } from "./worker.mjs";

const HOST = "arusha.casinosystem.app";
const PATH = "/api/hikvision/events";
const REGION = "eu-central-1";
const EGRESS = "203.0.113.7";
const AUTH = "Basic " + Buffer.from("synthetic:placeholder").toString("base64");
const opts = { HIKVISION_HOST: HOST, HIKVISION_MODE: "probe", HIKVISION_UPSTREAM_REGION: REGION };
const live = { ...opts, HIKVISION_MODE: "live", HIKVISION_EGRESS_IP: EGRESS };

function request({ url = "https://" + HOST + PATH, method = "POST", body, headers = {} } = {}) {
  return new Request(url, { method, body, headers });
}

function stub(status = 503, region = REGION) {
  return new Response(null, { status, headers: {
    "x-sb-edge-region": region,
    "x-deno-execution-id": "synthetic-execution",
    "www-authenticate": 'Basic realm="Arusha attendance"',
  } });
}

test("empty HTTPS POST reaches the fixed regional Edge Function and returns its observed 503", async () => {
  let sent;
  const response = await forward(request(), opts, (target, init) => {
    sent = new Request(target, init);
    assert.equal(init.redirect, "error");
    return stub();
  });
  assert.equal(sent.url, "https://rpehngjvwcnipvkouluu.supabase.co/functions/v1/hikvision-events?forceFunctionRegion=eu-central-1");
  assert.equal(sent.method, "POST");
  assert.equal(await sent.text(), "");
  assert.equal(response.status, 503);
  assert.equal(response.headers.get("x-deno-execution-id"), "synthetic-execution");
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.equal(await response.text(), "");
});

test("probe mode cannot forward a payload or a credential", async () => {
  const send = () => { assert.fail("unexpected upstream"); };
  assert.equal((await forward(request({ body: "{}" }), opts, send)).status, 413);
  assert.equal((await forward(request({ headers: { Authorization: AUTH } }), opts, send)).status, 403);
});

test("route is exact, HTTPS only and supports the separate API hostname when selected", async () => {
  const send = () => { assert.fail("unexpected upstream"); };
  for (const path of ["/", PATH + "/", PATH + "?debug=1"]) {
    assert.equal((await forward(request({ url: "https://" + HOST + path }), opts, send)).status, 404);
  }
  assert.equal((await forward(request({ url: "http://" + HOST + PATH }), opts, send)).status, 400);
  assert.equal((await forward(request({ method: "GET" }), opts, send)).status, 405);
  const other = "hikvision.arusha.casinosystem.app";
  assert.equal((await forward(request({ url: "https://" + other + PATH }),
    { ...opts, HIKVISION_HOST: other }, () => stub())).status, 503);
});

test("live mode checks Cloudflare source IP and preserves POST, bytes and Basic without forwarding cookies", async () => {
  const body = '{"synthetic":true}';
  const headers = { "CF-Connecting-IP": EGRESS, "Authorization": AUTH, "Content-Type": "application/json", Cookie: "synthetic=1" };
  const response = await forward(request({ body, headers }), live, async (target, init) => {
    const sent = new Request(target, init);
    assert.equal(sent.headers.get("Authorization"), AUTH);
    assert.equal(sent.headers.get("Cookie"), null);
    assert.equal(sent.headers.get("CF-Connecting-IP"), null);
    assert.equal(await sent.text(), body);
    return stub(401);
  });
  assert.equal(response.status, 401);
  assert.equal(response.headers.get("WWW-Authenticate"), 'Basic realm="Arusha attendance"');
  const send = () => { assert.fail("unexpected upstream"); };
  assert.equal((await forward(request({ body, headers: { ...headers, "CF-Connecting-IP": "203.0.113.8",
    "X-Forwarded-For": EGRESS } }), live, send)).status, 403);
  assert.equal((await forward(request({ body: "x".repeat(16_385), headers }), live, send)).status, 413);
});

test("wrong region, upstream HTML, and redirects cannot look like a verified handler response", async () => {
  for (const response of [stub(503, "us-east-1"), new Response("<html></html>", {
    status: 503, headers: { "Content-Type": "text/html", "x-sb-edge-region": REGION, "x-deno-execution-id": "x" },
  }), stub(307)]) {
    const result = await forward(request(), opts, () => response);
    assert.equal(result.status, 502);
    assert.equal(result.headers.get("x-deno-execution-id"), null);
  }
});

test("a cross-origin 307 preserves POST and body but standard fetch strips Basic", async () => {
  const hits = [];
  const upstream = createServer((req, res) => {
    const chunks = [];
    req.on("data", (part) => chunks.push(part));
    req.on("end", () => {
      hits.push({ method: req.method, basic: req.headers.authorization, body: Buffer.concat(chunks).toString() });
      res.writeHead(503).end();
    });
  });
  const redirector = createServer((_req, res) => {
    res.writeHead(307, { Location: "http://127.0.0.1:" + upstream.address().port }).end();
  });
  try {
    for (const server of [upstream, redirector]) {
      await new Promise((done) => server.listen(0, "127.0.0.1", done));
    }
    const response = await fetch("http://127.0.0.1:" + redirector.address().port,
      { method: "POST", headers: { Authorization: AUTH }, body: "fixture" });
    assert.equal(response.status, 503);
    assert.deepEqual(hits, [{ method: "POST", basic: undefined, body: "fixture" }]);
  } finally {
    for (const server of [upstream, redirector]) {
      await new Promise((done) => server.close(done));
    }
  }
});
