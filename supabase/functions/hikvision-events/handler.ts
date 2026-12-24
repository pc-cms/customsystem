import { SaxesParser } from "npm:saxes@6.0.0";

import { EnvelopeError, readHikvisionEnvelope } from "../_shared/hikvision-envelope.mjs";
const actions = new Map([
  ["checkIn", "start"], ["breakOut", "temporary_exit"],
  ["breakIn", "return"], ["checkOut", "end"],
]);

export type Event = {
  source_event_id: string;
  employee_id: string;
  occurred_at: string;
  action: string;
};

type Fields = Record<string, unknown>;

const record = (value: unknown): Fields | null =>
  value !== null && typeof value === "object" && !Array.isArray(value) ? value as Fields : null;

class BadRequest extends Error {}

function parseXml(text: string): Fields {
  const parser = new SaxesParser({ xmlns: true });
  const elementNames: string[] = [];
  const alert: Fields = Object.create(null);
  const detail: Fields = Object.create(null);
  const topFields = new Set(["dateTime", "eventType", "eventState"]);
  const eventFields = new Set(["serialNo", "employeeNoString", "attendanceStatus", "time"]);
  let field: { depth: number; name: string; target: Fields; text: string } | undefined;
  let foundDetail = false;

  parser.on("doctype", () => { throw new BadRequest(); });
  parser.on("error", () => { throw new BadRequest(); });
  parser.on("opentag", ({ local }) => {
    if (field) throw new BadRequest();
    elementNames.push(local);
    const depth = elementNames.length;
    if (depth === 1 && local !== "EventNotificationAlert") throw new BadRequest();
    if (depth === 2 && local === "AccessControllerEvent") {
      if (foundDetail) throw new BadRequest();
      foundDetail = true;
      alert.AccessControllerEvent = detail;
    }
    const target = depth === 2 && topFields.has(local) ? alert
      : depth === 3 && elementNames[1] === "AccessControllerEvent" && eventFields.has(local) ? detail
      : undefined;
    if (target) {
      if (local in target) throw new BadRequest();
      field = { name: local, target, depth, text: "" };
    }
  });
  parser.on("text", (value) => { if (field) field.text += value; });
  parser.on("closetag", () => {
    if (field?.depth === elementNames.length) {
      field.target[field.name] = field.text;
      field = undefined;
    }
    elementNames.pop();
  });
  parser.write(text).close();
  return alert;
}

export function isEatTimestamp(value: unknown): value is string {
  if (typeof value !== "string" || !/^20\d{2}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\+03:00$/.test(value)) {
    return false;
  }
  const mark = Date.parse(value);
  return Number.isFinite(mark)
    && new Date(mark + 3 * 3_600_000).toISOString().slice(0, 19) === value.slice(0, 19);
}

function parseEvent(text: string, media: string): Event | null {
  const alert = media === "application/json" ? record(JSON.parse(text)) : parseXml(text);
  if (typeof alert?.eventType !== "string") throw new BadRequest();
  if (alert.eventType !== "AccessControllerEvent" || alert.eventState === "inactive") return null;
  const detail = record(alert.AccessControllerEvent);
  if (!detail) throw new BadRequest();
  const action = typeof detail.attendanceStatus === "string" ? actions.get(detail.attendanceStatus) : undefined;
  if (!action) return null;

  const serial = typeof detail.serialNo === "number" && Number.isSafeInteger(detail.serialNo)
    ? String(detail.serialNo) : detail.serialNo;
  const employee = detail.employeeNoString;
  const mark = alert.dateTime;
  if (typeof employee !== "string" || !/^[A-Z0-9]{1,24}$/.test(employee)
    || typeof serial !== "string" || !/^\d{1,20}$/.test(serial)
    || !isEatTimestamp(mark) || (detail.time != null && detail.time !== mark)) throw new BadRequest();
  return { source_event_id: serial.replace(/^0+(?=\d)/, ""), employee_id: employee, occurred_at: mark, action };
}

const ingressHosts = new Set([
  "hik.arusha.casinosystem.app", "hik.dodoma.casinosystem.app",
  "hik.mbeya.casinosystem.app", "hik.mwanza.casinosystem.app",
]);

export type Device = { hostname: string; gatewayKey: string; username: string; password: string };

function identify(headers: Headers): Device | null {
  const hostname = headers.get("x-hikvision-host");
  const gatewayKey = headers.get("x-hikvision-gateway-key");
  const authorization = headers.get("authorization");
  if (!hostname || !ingressHosts.has(hostname) || !gatewayKey || !/^[a-f0-9]{64}$/.test(gatewayKey)
    || !authorization || authorization.length > 256) return null;
  const basic = /^Basic ([A-Za-z0-9+/]+={0,2})$/i.exec(authorization);
  if (!basic) return null;
  try {
    const credentials = /^([a-z0-9][a-z0-9_-]{2,47}):([A-Za-z0-9_-]{20,96})$/.exec(atob(basic[1]));
    return credentials ? { hostname, gatewayKey, username: credentials[1], password: credentials[2] } : null;
  } catch {
    return null;
  }
}

type Config = {
  region: string | undefined;
  approvedRegion: string | undefined;
  mode: string | undefined;
  managedArushaGateway?: boolean;
  exchange: (device: Device, event: Event | null) => Promise<string>;
};

function reply(status: number, challenge = false): Response {
  const headers = new Headers({ "Cache-Control": "no-store" });
  if (challenge) headers.set("WWW-Authenticate", 'Basic realm="Hikvision attendance"');
  return new Response(null, { status, headers });
}

const confirmed = new Set([
  "accepted", "duplicate", "pilot", "before_cutover",
  "review_mapping", "review_order", "review_plan", "review_time",
]);

async function hasEmptyProbeBody(request: Request): Promise<boolean> {
  const length = request.headers.get("content-length");
  if (length !== null && length !== "0") return false;
  if (!request.body) return true;

  const reader = request.body.getReader();
  let timeout: ReturnType<typeof setTimeout> | undefined;
  async function readEmptyStream() {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return true;
      if (value.byteLength !== 0) return false;
    }
  }
  try {
    return await Promise.race([
      readEmptyStream(),
      new Promise<boolean>((resolve) => { timeout = setTimeout(() => resolve(false), 1000); }),
    ]);
  } catch {
    return false;
  } finally {
    clearTimeout(timeout);
    void reader.cancel().catch(() => {});
  }
}

export function receiver(config: Config): (request: Request) => Promise<Response> {
  return async (request) => {
    const url = new URL(request.url);
    if (url.pathname !== "/hikvision-events" && url.pathname !== "/functions/v1/hikvision-events") return reply(404);
    if (request.method !== "POST") return reply(405);
    const arushaManagedHop = url.protocol === "http:" && config.managedArushaGateway
      && request.headers.get("x-hikvision-host") === "hik.arusha.casinosystem.app"
      && (config.mode === "live" || (
        config.mode === "auth-only" && request.headers.get("x-hikvision-probe") === "1"
      ));
    if ((url.protocol !== "https:" && !arushaManagedHop) || !config.region || config.region !== config.approvedRegion
      || (config.mode !== "auth-only" && config.mode !== "live")) return reply(503);
    const device = identify(request.headers);
    if (!device) return reply(401, true);
    const probe = config.mode === "auth-only" || request.headers.get("x-hikvision-probe") === "1";
    if (probe && !await hasEmptyProbeBody(request)) return reply(503);
    try {
      const auth = await config.exchange(device, null);
      if (auth === "unauthorized") return reply(401, true);
      if (auth !== "ready") return reply(503);
    } catch {
      return reply(503);
    }
    if (probe) return reply(204);
    let event: Event | null;
    try {
      const { media, text } = await readHikvisionEnvelope(request);
      event = parseEvent(text, media);
    } catch (error) {
      return reply(error instanceof EnvelopeError ? error.status : 400);
    }
    if (!event) return reply(200);
    try {
      const status = await config.exchange(device, event);
      if (status === "unauthorized") return reply(401, true);
      if (confirmed.has(status)) return reply(200);
      if (status === "conflict") return reply(409);
      if (status === "invalid") return reply(400);
    } catch {
      // The appliance retries. Avoid logging raw requests, responses or identifiers.
    }
    return reply(503);
  };
}
