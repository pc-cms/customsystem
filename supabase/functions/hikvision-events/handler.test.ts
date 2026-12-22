import { deepStrictEqual, equal } from "node:assert/strict";
import { receiver, type Event } from "./handler.ts";

const secret = "synthetic-hikvision-http-password";
const auth = "Basic " + btoa("aru-hikvision:" + secret);
const region = "eu-central-1";
const path = "https://test.invalid/functions/v1/hikvision-events";
const sample = {
  eventType: "AccessControllerEvent",
  dateTime: "2026-12-22T23:17:19+03:00",
  AccessControllerEvent: {
    employeeNoString: "EXAMPLE01", attendanceStatus: "checkIn", serialNo: 1701,
    name: "Synthetic Example", pictureURL: "synthetic-image-metadata",
  },
};
const normalized = { employee_id: "EXAMPLE01", action: "start", source_event_id: "1701", occurred_at: sample.dateTime };

function request(body = JSON.stringify(sample), authorization = auth, media = "application/json", url = path) {
  return new Request(url, { method: "POST", headers: { authorization, "content-type": media }, body });
}

Deno.test("waits for the durability RPC before acknowledging and sends only approved fields", async () => {
  const durable = Promise.withResolvers<string>();
  const began = Promise.withResolvers<void>();
  const endpoint = receiver({ region, approvedRegion: region, password: secret, async persist(event) {
    deepStrictEqual(event, normalized);
    began.resolve();
    return await durable.promise;
  } });
  let acknowledged = false;
  const response = endpoint(request()).then((value) => { acknowledged = true; return value; });
  await began.promise;
  equal(acknowledged, false);
  durable.resolve("accepted");
  equal((await response).status, 200);
});

Deno.test("namespace XML, native integer serial, inactive and non-attendance notifications", async () => {
  const stored: Event[] = [];
  const endpoint = receiver({ region, approvedRegion: region, password: secret, persist(event) {
    stored.push(event);
    return Promise.resolve("duplicate");
  } });
  const xml = '<EventNotificationAlert xmlns="http://www.hikvision.com/ver20/XMLSchema">' +
    '<eventType>AccessControllerEvent</eventType><dateTime>' + sample.dateTime + '</dateTime>' +
    '<AccessControllerEvent><serialNo>001701</serialNo><employeeNoString>EXAMPLE01</employeeNoString>' +
    '<attendanceStatus>checkIn</attendanceStatus></AccessControllerEvent></EventNotificationAlert>';
  equal((await endpoint(request(xml, auth, "application/xml"))).status, 200);
  equal((await endpoint(request(JSON.stringify({ ...sample, eventState: "inactive" })))).status, 200);
  equal((await endpoint(request('{"eventType":"heartBeat"}'))).status, 200);
  deepStrictEqual(stored, [normalized]);
});

Deno.test("rejects wrong region or Basic without touching event storage", async () => {
  let touched = false;
  function persist() { touched = true; return Promise.resolve("accepted"); }
  const endpoint = receiver({ region, approvedRegion: region, password: secret, persist });
  const challenge = await endpoint(request(undefined, "Basic Zm9v"));
  equal(challenge.status, 401);
  equal(challenge.headers.get("WWW-Authenticate"), 'Basic realm="Arusha attendance"');
  equal((await endpoint(request(undefined, auth, undefined, "http://test.invalid/hikvision-events"))).status, 503);
  for (const actual of [undefined, "us-east-1"]) {
    const other = receiver({ region: actual, approvedRegion: region, password: secret, persist });
    equal((await other(request())).status, 503);
  }
  equal(touched, false);
});

Deno.test("rejects malformed XML, oversized, multipart, normalized date errors, and lossy numeric serials", async () => {
  const endpoint = receiver({ region, approvedRegion: region, password: secret, persist() {
    throw Error("must not call persistence");
  } });
  equal((await endpoint(request('<!DOCTYPE a [<!ENTITY data "value">]><EventNotificationAlert/>', auth, "text/xml"))).status, 400);
  equal((await endpoint(request("x".repeat(16_385)))).status, 413);
  equal((await endpoint(request("image", auth, "multipart/form-data"))).status, 415);
  equal((await endpoint(request(JSON.stringify({ ...sample, dateTime: "2026-02-31T18:17:19+03:00" })))).status, 400);
  equal((await endpoint(request(JSON.stringify({ ...sample,
    AccessControllerEvent: { ...sample.AccessControllerEvent, serialNo: 10 ** 19 } })))).status, 400);
});

Deno.test("keeps transient failures retryable and exposes duplicate/conflict semantics", async () => {
  const statuses = ["unavailable", "conflict", "review_mapping", "duplicate"];
  const endpoint = receiver({ region, approvedRegion: region, password: secret,
    persist: () => Promise.resolve(statuses.shift()!) });
  for (const status of [503, 409, 200, 200]) {
    equal((await endpoint(request())).status, status);
  }
  equal((await endpoint(new Request(path))).status, 405);
  equal((await endpoint(request(undefined, auth, undefined, "https://test.invalid/functions/v1/another"))).status, 404);
});

Deno.test("a correct synthetic Basic password reaches validation without storing any event", async () => {
  const fixture = crypto.randomUUID().replaceAll("-", "");
  const credentials = "Basic " + btoa("aru-hikvision:" + fixture);
  let writes = 0;
  const endpoint = receiver({ region, approvedRegion: region, password: fixture, persist() {
    writes++;
    throw new Error("The authentication test must not write");
  } });
  const denied = await endpoint(request("", "Basic Zm9v"));
  equal(denied.status, 401);
  equal(denied.headers.get("WWW-Authenticate"), 'Basic realm="Arusha attendance"');
  equal((await endpoint(request("", credentials))).status, 400);
  equal(writes, 0);
});
