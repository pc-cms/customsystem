import assert from "node:assert/strict";
import { test } from "node:test";
import { route } from "./worker.mjs";

const auth = "Basic " + btoa("aru-device:synthetic-fixture-password");
const origin = "https://abcdefghijklmnopqrst.supabase.co";
const gateway = "a".repeat(64);
const env = {
  HIKVISION_HOST: "hik.arusha.casinosystem.app",
  HIKVISION_PROJECT_ORIGIN: origin,
  HIKVISION_REGION: "eu-central-1",
  HIKVISION_GATEWAY_KEY: gateway,
  HIKVISION_MODE: "auth-only",
};
const path = "/api/hikvision/events";
function post(url = "https://" + env.HIKVISION_HOST + path, headers = {}, body = undefined) {
  return new Request(url, { method: "POST", headers, body });
}

test("exact public path proxies upstream 503 in probe mode", async () => {
  let calls = 0;
  const send = (url, request) => {
    calls++;
    assert.equal(url.href, origin + "/functions/v1/hikvision-events?forceFunctionRegion=eu-central-1");
    assert.equal(request.redirect, "error");
    assert.equal(request.method, "POST");
    assert.equal(request.body, "");
    assert.equal(request.headers.has("Authorization"), false);
    return new Response(null, { status: 503, headers: { "x-sb-edge-region": "eu-central-1" } });
  };
  const probe = { ...env, HIKVISION_MODE: "probe" };
  const result = await route(post(), probe, send);
  assert.equal(result.status, 503);
  assert.equal(result.headers.get("x-sb-edge-region"), "eu-central-1");
  assert.equal((await route(post(undefined, { Authorization: auth }), probe, send)).status, 403);
  for (const url of ["/", path + "/extra", path + "?region=unexpected"]) {
    assert.equal((await route(post("https://" + env.HIKVISION_HOST + url), probe, send)).status, 404);
  }
  assert.equal((await route(new Request("https://" + env.HIKVISION_HOST + path), probe, send)).status, 405);
  assert.equal(calls, 1);
  const html = () => new Response("<html></html>", { headers: { "Content-Type": "text/html" } });
  const invalidUpstream = await route(post(), probe, html);
  assert.equal(invalidUpstream.status, 503);
  assert.equal(await invalidUpstream.text(), "");
});

test("scopes only to fixed hostname and injects trusted headers even after IP failover", async () => {
  let calls = 0;
  const send = (_url, request) => {
    calls++;
    assert.deepEqual(Object.fromEntries(request.headers), {
      authorization: auth, "x-hikvision-gateway-key": gateway, "x-hikvision-host": env.HIKVISION_HOST,
      "x-hikvision-probe": "1",
    });
    assert.equal(request.body, "");
    return new Response(null, { status: 204 });
  };
  const incoming = {
    Authorization: auth, "X-Hikvision-Host": "hik.dodoma.casinosystem.app",
    "X-Hikvision-Gateway-Key": "b".repeat(64), Cookie: "synthetic",
  };
  for (const ip of [undefined, "192.0.2.1", "198.51.100.1", "2001:db8::5"]) {
    const headers = ip ? { ...incoming, "CF-Connecting-IP": ip } : incoming;
    assert.equal((await route(post(undefined, headers), env, send)).status, 204);
  }
  assert.equal((await route(post("https://hik.dodoma.casinosystem.app" + path, incoming), env, send)).status, 404);
  assert.equal((await route(post(undefined, incoming, "synthetic event"), env, send)).status, 503);
  assert.equal(calls, 4);
});

test("same configuration contract serves another city, never forwards cookies, oversized or multipart", async () => {
  const dodoma = { ...env, HIKVISION_HOST: "hik.dodoma.casinosystem.app", HIKVISION_MODE: "live" };
  const url = "https://" + dodoma.HIKVISION_HOST + path;
  let calls = 0;
  const send = async (_url, request) => {
    calls++;
    assert.equal(request.headers.get("X-Hikvision-Host"), dodoma.HIKVISION_HOST);
    assert.equal(request.headers.has("Cookie"), false);
    assert.equal(request.headers.has("X-Hikvision-Probe"), false);
    assert.equal(await new Response(request.body).text(), '{"synthetic":true}');
    return new Response(null, { status: 200 });
  };
  const headers = { Authorization: auth, "Content-Type": "application/json", Cookie: "synthetic", "X-Hikvision-Probe": "1" };
  assert.equal((await route(post(url, headers, '{"synthetic":true}'), dodoma, send)).status, 200);
  assert.equal((await route(post(url, { ...headers, "Content-Length": "16385" }, "x"), dodoma, send)).status, 413);
  assert.equal((await route(post(url, { ...headers, "Content-Type": "multipart/form-data" }, "x"), dodoma, send)).status, 400);
  assert.equal((await route(post(url, headers, "x"), { ...dodoma, HIKVISION_PROJECT_ORIGIN: "https://test.invalid" }, send)).status, 503);
  assert.equal(calls, 1);
});

test("native multipart forwards only validated metadata and rejects photos or cross-site requests locally", async () => {
  const live = { ...env, HIKVISION_MODE: "live" };
  const boundary = "HikvisionBoundaryTest";
  const type = 'multipart/form-data; boundary="' + boundary + '"';
  const header = "--" + boundary + '\r\nContent-Disposition: form-data; name="event_log"\r\n'
    + "Content-Type: application/json; charset=UTF-8\r\n\r\n";
  const end = "\r\n--" + boundary + "--\r\n";
  const url = "https://" + env.HIKVISION_HOST + path;
  const json = JSON.stringify({ eventType: "AccessControllerEvent", AccessControllerEvent: { serialNo: 8 } });
  let calls = 0;
  const send = (_url, request) => {
    calls++;
    assert.equal(request.headers.get("Content-Type"), "application/json");
    assert.equal(request.headers.has("Content-Length"), false);
    assert.equal(request.body, json);
    return new Response(null, { status: 200 });
  };
  const headers = { Authorization: auth, "Content-Type": type };
  assert.equal((await route(post(url, headers, header + json + end), live, send)).status, 200);
  assert.equal((await route(post(url, headers, header + '{"pictureURL":"https://example.invalid/photo"}' + end),
    live, send)).status, 400);
  const imagePart = "\r\n--" + boundary + '\r\nContent-Disposition: form-data; name="image"\r\n'
    + "Content-Type: image/jpeg\r\n\r\nsynthetic image";
  assert.equal((await route(post(url, headers, header + json + imagePart + end), live, send)).status, 400);
  assert.equal((await route(post(url, headers, header + " ".repeat(16_384) + end), live, send)).status, 413);
  assert.equal((await route(post("https://hik.mwanza.casinosystem.app" + path, headers, header + json + end),
    live, send)).status, 404);
  assert.equal(calls, 1);
});
