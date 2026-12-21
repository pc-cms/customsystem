import { Buffer } from "node:buffer";
import { createDecipheriv } from "node:crypto";
import { contactNumbers } from "./contact.mjs";
const api = "https://gmail.googleapis.com/gmail/v1/users/me/";
const scope = "https://www.googleapis.com/auth/gmail.readonly";
const kinds = new Map([
  ["application/pdf", "pdf"],
  ["image/png", "png"],
  ["image/jpeg", "jpg"],
  ["text/plain", "txt"],
  [
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    "docx",
  ],
]);
const positions = [
  ["Casino Dealer", /\b(?:casino )?dealer\b/i],
  ["Slot Attendant", /\bslot[s ]*attendant\b/i],
  ["Floor Supervisor", /\bfloor supervisor\b/i],
  ["Cashier", /\bcashier\b/i],
  ["Bartender", /\bbar ?tender\b/i],
  ["Waiter/Waitress", /\bwait(?:er|ress)\b/i],
  ["Security Officer", /\bsecurity (?:officer|guard)\b/i],
  ["Housekeeping Staff", /\b(?:housekeep\w*|cleaner)\b/i],
];
function requireOK(ok) {
  if (!ok) throw Error("Intake unavailable");
}
function segment(v) {
  requireOK(typeof v === "string" && /^[A-Za-z0-9_-]+$/.test(v));
  return v;
}
function decode(v) {
  requireOK(typeof v === "string" && /^[A-Za-z0-9_-]+={0,2}$/.test(v));
  return Buffer.from(v, "base64url");
}
function flatten(p, depth = 0) {
  requireOK(p && depth < 18);
  if (/^message\//i.test(p.mimeType)) return [];
  return [p, ...(p.parts || []).flatMap((x) => flatten(x, depth + 1))];
}
function candidateNames(text) {
  const names = new Map();
  const lines = text.split(/\r?\n/);
  for (const line of lines) {
    if (/^\s*(?:references?|referees?|emergency contacts?|on .+ wrote|[- ]*forwarded message)\s*[:\-–—]*\s*$/i.test(line)) break;
    const match = line.match(/^[ \t]*(?:full name|candidate name|applicant name|name|jina kamili|jina)[ \t]*[:=][ \t]*([^\r\n<>]{2,100})$/i);
    if (!match) continue;
    const name = match[1].trim().replace(/\s+/g, " ");
    if (/^[\p{L}\p{M}]+(?:[’'-][\p{L}\p{M}]+)*(?: [\p{L}\p{M}]+(?:[’'-][\p{L}\p{M}]+)*){1,5}$/u.test(name)) {
      names.set(name.normalize("NFC").toLowerCase(), name);
    }
  }
  return names;
}

export async function application(msg, context, get, readCv) {
  if (
    msg.labelIds?.some((l) =>
      ["SPAM", "TRASH", "DRAFT", "SENT", "CHAT"].includes(l)
    )
  ) return;
  const parts = flatten(msg.payload);
  const header = (k) =>
    msg.payload.headers?.find((h) => h.name.toLowerCase() === k)?.value || "";
  const from = header("from"), subject = header("subject").slice(0, 500);
  const addresses = from.match(/[\w.+-]+@[\w.-]+\.[a-z]{2,}/ig) || [];
  const reply = addresses.length === 1 ? addresses[0].toLowerCase() : null;
  if (
    reply === context.mailbox ||
    /(?:no[._-]?reply|mailer-daemon|postmaster)@/i.test(from) ||
    (header("auto-submitted") &&
      header("auto-submitted").toLowerCase() !== "no") ||
    header("list-id") ||
    /^(?:out of office|automatic reply|delivery status notification)/i.test(
      subject,
    )
  ) return;
  const content = parts.filter((p) =>
    !p.filename && !p.body?.attachmentId && p.body?.data
  );
  const body = content.find((p) => p.mimeType === "text/plain") ||
    content.find((p) => p.mimeType === "text/html");
  let text = body
    ? decode(body.body.data).toString("utf8").slice(0, 12000)
    : "";
  if (body?.mimeType === "text/html") {
    text = text.replace(/<blockquote\b[^>]*>[\s\S]*?<\/blockquote>/gi, "")
      .replace(/<br\b[^>]*>|<\/(?:p|div|li|tr)>/gi, "\n")
      .replace(/<[^>]*>/g, " ").replace(/&nbsp;|&#160;/gi, " ").replace(/&plus;|&#43;/gi, "+");
  }
  const files = parts.filter((p) =>
    p.filename &&
    !p.headers?.some((h) =>
      h.name.toLowerCase() === "content-disposition" && /^inline/i.test(h.value)
    )
  );
  const names = files.map((f) => f.filename).join(" ").replace(/[_-]/g, " ");
  const signal =
    /\b(?:curriculum vitae|cv|resume|résumé|job application|applying for|application for|maombi ya kazi|naomba kazi|wasifu)\b/iu;
  const roles = positions.filter(([, rx]) => rx.test(subject)).map(([r]) => r);
  if (
    !signal.test(names) && !signal.test(subject + " " + text.slice(0, 2200)) &&
    !(files.length &&
      (roles.length || /\b(?:application|vacancy|maombi)\b/i.test(subject)))
  ) return;
  if (/^\s*(?:re|fw|fwd):/i.test(subject) && !files.length) return;
  const fields = {};
  const bodyNames = candidateNames(text);
  if (bodyNames.size === 1) fields.name = [...bodyNames.values()][0];
  const reportedEmail = text.match(/^e-?mail\s*[:=]\s*([\w.+-]+@[\w.-]+\.[a-z]{2,})\s*$/im);
  if (reportedEmail) fields.email = reportedEmail[1];
  const emailPhones = contactNumbers(text);
  const cvPhones = new Set();
  const cvNames = new Map();
  let checkedCv = 0;
  const docs = [];
  let size = 0;
  for (const f of files) {
    const kind = kinds.get(f.mimeType?.toLowerCase());
    if (
      !kind || docs.length >= 8 || !f.body || f.body.size > 8388608 ||
      size + f.body.size > 12582912
    ) continue;
    const part = f.body.attachmentId
      ? await get(
        "messages/" + segment(msg.id) + "/attachments/" +
          segment(f.body.attachmentId),
      )
      : f.body;
    if (!part.data) continue;
    const data = decode(part.data);
    requireOK(f.body.size == null || data.length === f.body.size);
    if (
      !data.length || data.length > 8388608 || size + data.length > 12582912
    ) continue;
    size += data.length;
    docs.push({ kind, data: data.toString("base64") });
    if ((!emailPhones.size || !bodyNames.size) && checkedCv < 2 && ["txt", "pdf", "docx"].includes(kind) && data.length <= 2097152) {
      checkedCv++;
      try {
        const content = kind === "txt" ? data.subarray(0, 20000).toString("utf8") : await readCv?.(kind, data);
        if (content) {
          if (!emailPhones.size) for (const phone of contactNumbers(content)) cvPhones.add(phone);
          if (!bodyNames.size) for (const [key, name] of candidateNames(content)) cvNames.set(key, name);
        }
      } catch {
        // Keep the application and original CV if text extraction fails.
      }
    }
  }
  if (!bodyNames.size && cvNames.size === 1) fields.name = [...cvNames.values()][0];
  const phones = emailPhones.size ? emailPhones : cvPhones;
  if (phones.size === 1) fields.phone = [...phones][0];
  return {
    ...context,
    key: msg.id,
    received: new Date(Number(msg.internalDate)).toISOString(),
    reply,
    fields,
    positions: roles,
    docs,
    review: true,
  };
}

export async function poll(
  { rpc, remote, siteList, key, clientId, clientSecret, readCv, now = Date.now },
) {
  const sites = await rpc("Sites", {});
  requireOK(Array.isArray(sites));
  async function read(url, opts) {
    const r = await remote(url, {
      ...opts,
      redirect: "error",
      signal: AbortSignal.timeout(12000),
    });
    requireOK(r.ok);
    return r.json();
  }
  async function sync(s) {
    const { site, generation, mailbox } = s;
    const context = { site, generation, mailbox };
    if (!siteList.some((x) => x.id === site && x.mailbox === mailbox)) {
      return false;
    }
    try {
      const data = Buffer.from(s.sealed, "base64");
      const cipher = createDecipheriv(
        "aes-256-gcm",
        Buffer.from(key, "base64"),
        data.subarray(0, 12),
      );
      cipher.setAAD(Buffer.from(JSON.stringify([site, generation, mailbox])));
      cipher.setAuthTag(data.subarray(-16));
      const refresh = Buffer.concat([
        cipher.update(data.subarray(12, -16)),
        cipher.final(),
      ]).toString();
      const t = await read("https://oauth2.googleapis.com/token", {
        method: "POST",
        body: new URLSearchParams({
          client_id: clientId,
          client_secret: clientSecret,
          grant_type: "refresh_token",
          refresh_token: refresh,
        }),
      });
      requireOK(t.access_token && (!t.scope || t.scope === scope));
      const get = (path) =>
        read(api + path, {
          headers: { Authorization: "Bearer " + t.access_token },
        });
      requireOK((await get("profile")).emailAddress?.toLowerCase() === mailbox);
      const since = Date.parse(s.since);
      requireOK(Number.isFinite(since));
      // Read the newest page on every tick, including during a long first import.
      const resume = s.cursor;
      let next = null;
      const started = now();
      for (let i = 0; i < 3; i++) {
        const q = new URLSearchParams({
          maxResults: "20",
          q: "after:" + (Math.floor(since / 1000) - 1) + " -in:sent -in:drafts",
        });
        if (next) q.set("pageToken", next);
        const page = await get("messages?" + q);
        for (const item of page.messages || []) {
          const id = segment(item.id);
          const seen = await rpc("Seen", { ...context, key: id });
          requireOK(typeof seen === "boolean");
          if (!seen) {
            const msg = await get("messages/" + id + "?format=full");
            requireOK(
              msg.id === id && Number.isFinite(Number(msg.internalDate)),
            );
            if (Number(msg.internalDate) >= since) {
              const input = await application(msg, context, get, readCv);
              if (input) {
                const result = await rpc("Import", input);
                requireOK(result?.id || result?.duplicate === true);
              }
            }
          }
          if (now() - started > 65000) return true;
        }
        if (i === 0 && resume) {
          next = resume;
          continue;
        }
        next = page.nextPageToken || null;
        requireOK(await rpc("Page", { ...context, next }) === true);
        if (!next || now() - started > 50000) break;
      }
      return true;
    } catch {
      await rpc("Failure", context).catch(() => {});
      return false;
    }
  }
  // Sequential to bound memory when attachments are large. Rotate first city.
  let success = true;
  const start = Math.floor(now() / 300000) % Math.max(1, sites.length);
  const begin = now();
  for (let i = 0; i < sites.length; i++) {
    if (now() - begin > 35000) return false;
    if (!await sync(sites[(start + i) % sites.length])) success = false;
  }
  return success;
}
