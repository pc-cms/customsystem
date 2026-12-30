import assert from "node:assert/strict";
import { test } from "node:test";
import { route } from "./worker.mjs";
import { receiver, type Event } from "../../supabase/functions/hikvision-events/handler.ts";

const host = "hik.mwanza.casinosystem.app";
const path = "/api/hikvision/events";
const password = "synthetic-mwz-credential";
const key = "a".repeat(64);
const timestamp = "2026-01-02T13:34:56+03:00";
const auth = "Basic " + btoa("mwz-fixture:" + password);

function setup(mode = "live") {
  const stored = new Map<string, Event>();
  const outcomes: string[] = [];
  const endpoint = receiver({
    region: "eu-west-1", approvedRegion: "eu-west-1", mode,
    async exchange(device, event) {
      if (device.hostname !== host || device.gatewayKey !== key || device.username !== "mwz-fixture" || device.password !== password) return "unauthorized";
      if (!event) return "ready";
      const receipt = device.hostname + "/" + event.source_event_id;
      const previous = stored.get(receipt);
      if (previous && JSON.stringify(previous) !== JSON.stringify(event)) {
        outcomes.push("conflict");
        return "conflict";
      }
      if (previous) {
        outcomes.push("duplicate");
        return "duplicate";
      }
      stored.set(receipt, event);
      outcomes.push("accepted");
      return "accepted";
    },
  });
  const env = {HIKVISION_HOST:host,HIKVISION_MODE:mode,HIKVISION_REGION:"eu-west-1",HIKVISION_PROJECT_ORIGIN:"https://aaaaaaaaaaaaaaaaaaaa.supabase.co",HIKVISION_GATEWAY_KEY:key};
  let forwarded = 0;
  function call(body: string | null, hostname = host, authorization = auth) {
    const req = new Request("https://" + hostname + path, {
      method: "POST", body, headers: {authorization, "content-type":"application/json",
        "x-hikvision-host":"hik.arusha.casinosystem.app","content-length":String(body?.length ?? 0)},
    });
    return route(req,env,async (url, options) => {
      forwarded++;
      const headers = new Headers(options?.headers);
      if (options?.body === "") headers.set("content-length","0");
      return endpoint(new Request(url, {...options, headers}));
    });
  }
  return {call,stored,outcomes,forwarded:()=>forwarded};
}

const frame = (attendanceStatus:string, serialNo:string, employeeNoString="00127", time=timestamp) => JSON.stringify({
  eventType:"AccessControllerEvent",eventState:"active",dateTime:time,
  AccessControllerEvent:{serialNo,employeeNoString,attendanceStatus},
});

test("Mwanza auth-only scope cannot emit events or reuse another site's route", async () => {
  const h = setup("auth-only");
  assert.equal((await h.call(null)).status,204);
  assert.equal((await h.call(null,"hik.arusha.casinosystem.app")).status,404);
  assert.equal((await h.call(frame("checkIn","77"))).status,503);
  assert.equal((await h.call(null,host,"Basic "+btoa("aru-fixture:synthetic-aru-credential"))).status,401);
  assert.equal(h.forwarded(),2);
  assert.equal(h.stored.size,0);
});

test("Mwanza maps four statuses and preserves exact employee ID and EAT timestamp", async () => {
  const h = setup();
  for (const [status,serial] of [["checkIn","00077"],["breakOut","78"],["breakIn","79"],["checkOut","80"]]) {
    assert.equal((await h.call(frame(status,serial))).status,200);
  }
  assert.equal((await h.call(frame("undefined","500"))).status,200);
  const events = [...h.stored.values()];
  assert.deepEqual(events.map(e=>e.action),["start","temporary_exit","return","end"]);
  assert.ok(events.every(e=>e.employee_id==="00127" && e.occurred_at===timestamp));
  assert.equal(events[0].source_event_id,"77");
});

test("Mwanza resends do not duplicate and a collision leaves the original intact", async () => {
  const h = setup();
  assert.equal((await h.call(frame("checkIn","00077"))).status,200);
  assert.equal((await h.call(frame("checkIn","77"))).status,200);
  assert.equal((await h.call(frame("checkOut","77"))).status,409);
  assert.deepEqual(h.outcomes,["accepted","duplicate","conflict"]);
  assert.equal(h.stored.size,1);
  assert.equal([...h.stored.values()][0].action,"start");
});
