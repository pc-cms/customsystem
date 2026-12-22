import { deepStrictEqual, equal } from "node:assert/strict";
import { receiver, type Event } from "./handler.ts";

const secret = "synthetic-hikvision-http-password";
const auth = "Basic " + btoa("aru-hikvision:" + secret);
const gatewayKey = "a".repeat(64);
const hostname = "hik.arusha.casinosystem.app";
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

function request(body = JSON.stringify(sample), authorization = auth, media = "application/json", url = path,
  host = hostname, gateway = gatewayKey) {
  return new Request(url, { method: "POST", headers: {
    authorization, "content-type": media, "x-hikvision-host": host, "x-hikvision-gateway-key": gateway,
    "content-length": String(new TextEncoder().encode(body).length),
  }, body });
}

async function authorize(device: Parameters<Parameters<typeof receiver>[0]["exchange"]>[0], event: Event | null,
  persist: (event: Event) => Promise<string>) {
  if (device.hostname !== hostname || device.gatewayKey !== gatewayKey
    || device.username !== "aru-hikvision" || device.password !== secret) return "unauthorized";
  return event ? await persist(event) : "ready";
}

function live(persist: (event: Event) => Promise<string>, actual: string | undefined = region) {
  return receiver({ region: actual, approvedRegion: region, mode: "live",
    exchange: (device, event) => authorize(device, event, persist) });
}

Deno.test("waits for the durability RPC before acknowledging and sends only approved fields", async () => {
  const durable = Promise.withResolvers<string>();
  const began = Promise.withResolvers<void>();
  const endpoint = live(async (event) => {
    deepStrictEqual(event, normalized);
    began.resolve();
    return await durable.promise;
  });
  let acknowledged = false;
  const response = endpoint(request()).then((value) => { acknowledged = true; return value; });
  await began.promise;
  equal(acknowledged, false);
  durable.resolve("accepted");
  equal((await response).status, 200);
});

Deno.test("namespace XML, native integer serial, inactive and non-attendance notifications", async () => {
  const stored: Event[] = [];
  const endpoint = live((event) => {
    stored.push(event);
    return Promise.resolve("duplicate");
  });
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
  const endpoint = live(persist);
  const challenge = await endpoint(request(undefined, "Basic Zm9v"));
  equal(challenge.status, 401);
  equal(challenge.headers.get("WWW-Authenticate"), 'Basic realm="Hikvision attendance"');
  equal((await endpoint(request(undefined, auth, undefined, "http://test.invalid/hikvision-events"))).status, 503);
  for (const actual of [undefined, "us-east-1"]) {
    const other = live(persist, actual ?? "");
    equal((await other(request())).status, 503);
  }
  equal(touched, false);
});

Deno.test("rejects malformed XML, oversized, invalid multipart, normalized date errors, and lossy numeric serials", async () => {
  const endpoint = live(() => {
    throw Error("must not call persistence");
  });
  equal((await endpoint(request('<!DOCTYPE a [<!ENTITY data "value">]><EventNotificationAlert/>', auth, "text/xml"))).status, 400);
  equal((await endpoint(request("x".repeat(16_385)))).status, 413);
  equal((await endpoint(request("image", auth, "multipart/form-data"))).status, 400);
  equal((await endpoint(request(JSON.stringify({ ...sample, dateTime: "2026-02-31T18:17:19+03:00" })))).status, 400);
  equal((await endpoint(request(JSON.stringify({ ...sample,
    AccessControllerEvent: { ...sample.AccessControllerEvent, serialNo: 10 ** 19 } })))).status, 400);
});

Deno.test("keeps transient failures retryable and exposes duplicate/conflict semantics", async () => {
  const statuses = ["unavailable", "conflict", "review_mapping", "duplicate"];
  const endpoint = live(() => Promise.resolve(statuses.shift()!));
  for (const status of [503, 409, 200, 200]) {
    equal((await endpoint(request())).status, status);
  }
  equal((await endpoint(new Request(path))).status, 405);
  equal((await endpoint(request(undefined, auth, undefined, "https://test.invalid/functions/v1/another"))).status, 404);
});

Deno.test("auth-only mode validates scoped credentials without authorizing a write", async () => {
  let writes = 0;
  const endpoint = receiver({ region, approvedRegion: region, mode: "auth-only",
    exchange: (device, event) => authorize(device, event, () => {
      writes++;
      throw new Error("The authentication test must not write");
    }),
  });
  equal((await endpoint(request("", "Basic Zm9v"))).status, 401);
  equal((await endpoint(request("", auth, undefined, path, "hik.dodoma.casinosystem.app"))).status, 401);
  equal((await endpoint(request("", auth, undefined, path, hostname, "b".repeat(64)))).status, 401);
  equal((await endpoint(request(""))).status, 204);
  equal((await endpoint(request())).status, 503);
  const projectLive = live(() => {
    writes++;
    throw new Error("The site authentication probe must not write");
  });
  const siteProbe = request("");
  siteProbe.headers.set("x-hikvision-probe", "1");
  equal((await projectLive(siteProbe)).status, 204);
  const nonempty = request();
  nonempty.headers.set("x-hikvision-probe", "1");
  equal((await projectLive(nonempty)).status, 503);
  equal(writes, 0);
});

const boundary = "----HikvisionFixture-0786";
const multipart = 'multipart/form-data; boundary="' + boundary + '"';
const metadataSample = {
  ...sample,
  AccessControllerEvent: { employeeNoString: "EXAMPLE01", attendanceStatus: "checkIn", serialNo: 1701 },
};

function nativePart(text: string, media = "application/json; charset=UTF-8", disposition = 'name="event_log"') {
  return "--" + boundary + "\r\nContent-Disposition: form-data; " + disposition
    + "\r\nContent-Type: " + media + "\r\n\r\n" + text;
}

function nativeForm(text: string, media?: string, disposition?: string) {
  return nativePart(text, media, disposition) + "\r\n--" + boundary + "--\r\n";
}

Deno.test("native multipart normalizes JSON and XML, preserves serial replay and ignores non-attendance", async () => {
  const observed: Event[] = [];
  const endpoint = live((event) => {
    const replay = observed.some((item) => item.source_event_id === event.source_event_id);
    observed.push(event);
    return Promise.resolve(replay ? "duplicate" : "accepted");
  });
  const event = JSON.stringify(metadataSample);
  const noAttendanceMark = JSON.stringify({
    ...metadataSample, AccessControllerEvent: { serialNo: 6, majorEventType: 5, subEventType: 1 },
  });
  const xml = '<EventNotificationAlert xmlns="http://www.hikvision.com/ver20/XMLSchema">' +
    '<eventType>AccessControllerEvent</eventType><dateTime>' + sample.dateTime + '</dateTime>' +
    '<AccessControllerEvent><serialNo>001701</serialNo><employeeNoString>EXAMPLE01</employeeNoString>' +
    '<attendanceStatus>checkIn</attendanceStatus></AccessControllerEvent></EventNotificationAlert>';
  equal((await endpoint(request(nativeForm(event), auth, multipart))).status, 200);
  equal((await endpoint(request(nativeForm(event), auth, multipart))).status, 200);
  equal((await endpoint(request(nativeForm(xml, "application/xml"), auth, multipart))).status, 200);
  equal((await endpoint(request(nativeForm(noAttendanceMark), auth, multipart))).status, 200);
  deepStrictEqual(observed, [normalized, normalized, normalized]);
});

Deno.test("native multipart rejects invalid, non-minimal or oversized envelopes without a write", async () => {
  let writes = 0;
  const endpoint = live(() => { writes++; return Promise.resolve("accepted"); });
  const json = JSON.stringify(metadataSample);
  const outside = '\r\n' + nativePart("synthetic photo", "image/jpeg", 'name="picture"; filename="capture.jpg"');
  const attempts: Array<[string, string, number]> = [
    [nativeForm(json), "multipart/form-data; boundary=does-not-match", 400],
    [nativeForm(json), "multipart/form-data; boundary=" + "a".repeat(71), 400],
    [nativeForm(json), multipart + "; boundary=duplicate", 400],
    [nativeForm(json) + "trailing bytes", multipart, 400],
    [nativePart(json) + outside + "\r\n--" + boundary + "--\r\n", multipart, 400],
    [nativeForm(json, "image/jpeg"), multipart, 415],
    [nativeForm(json, "application/json; charset=iso-8859-1"), multipart, 415],
    [nativeForm(json, undefined, 'name="event_log"; filename="event_log.json"'), multipart, 400],
    [nativeForm(json, undefined, 'name="unknown"'), multipart, 400],
    [nativeForm(json).replace("Content-Type:", "X-Part-Other: 1\r\nContent-Type:"), multipart, 400],
    [nativeForm("{bad json}"), multipart, 400],
    [nativeForm(json).replace("EXAMPLE01", ""), multipart, 400],
    [nativeForm(JSON.stringify({ ...metadataSample, extra: "https://example.invalid/file" })), multipart, 400],
    [nativeForm(JSON.stringify({ ...metadataSample, fingerprintTemplate: "synthetic" })), multipart, 400],
    [nativeForm('<EventNotificationAlert><pictureURL>http://example.invalid</pictureURL></EventNotificationAlert>',
      "application/xml"), multipart, 400],
    [nativeForm("a".repeat(16_384)), multipart, 413],
  ];
  for (const [body, type, status] of attempts) {
    equal((await endpoint(request(body, auth, type))).status, status);
  }
  const crossSite = request(nativeForm(json), auth, multipart, path, "hik.dodoma.casinosystem.app");
  equal((await endpoint(crossSite)).status, 401);
  equal(crossSite.bodyUsed, false);
  equal(writes, 0);
});
