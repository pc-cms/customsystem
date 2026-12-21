import test from "node:test";
import assert from "node:assert/strict";
import { createCipheriv, randomBytes, randomUUID } from "node:crypto";
import { application, poll } from "../supabase/functions/recruitment/poll.mjs";

function build(
  { foreign = false, denied = false, drift = false, missing = false } = {},
) {
  const k = randomBytes(32),
    iv = randomBytes(12),
    site = randomUUID(),
    generation = randomUUID();
  const mailbox = "hr.arusha@example.invalid";
  const c = createCipheriv("aes-256-gcm", k, iv);
  c.setAAD(Buffer.from(JSON.stringify([site, generation, mailbox])));
  const sealed = Buffer.concat([
    iv,
    c.update("fake"),
    c.final(),
    c.getAuthTag(),
  ]).toString("base64");
  const calls = [], saved = [], requests = [], seen = new Set(["old"]);
  const rpc = async (name, input) => {
    calls.push(name);
    if (name === "Sites") {
      return [{
        site,
        generation: drift ? randomUUID() : generation,
        mailbox,
        sealed,
        since: "2026-11-01T00:00:00+03:00",
      }];
    }
    assert.equal(input.site, site);
    if (name === "Seen") return seen.has(input.key);
    if (name === "Import") {
      saved.push(input);
      seen.add(input.key);
      return { id: "test" };
    }
    return true;
  };
  const remote = async (url, opts) => {
    assert.equal(opts.redirect, "error");
    requests.push(url);
    const reply = (x) => ({ ok: true, json: async () => x });
    if (url === "https://oauth2.googleapis.com/token") {
      return reply({ access_token: "fake" });
    }
    assert.ok(
      url.startsWith("https://gmail.googleapis.com/gmail/v1/users/me/"),
    );
    if (url.endsWith("profile")) {
      return reply({
        emailAddress: foreign ? "else@example.invalid" : mailbox,
      });
    }
    if (url.includes("messages?")) {
      if (url.includes("pageToken=")) return reply({});
      return reply({
        messages: ["old", "cv", "other", "before", "auto"].map((id) => ({
          id,
        })),
        nextPageToken: "next",
      });
    }
    if (url.endsWith("/attachments/part")) {
      return missing ? { ok: false } : reply({ data: "YWJj" });
    }
    const id = url.split("/").pop().split("?")[0];
    return reply({
      id,
      internalDate: String(
        Date.parse(id === "before" ? "2026-10-10" : "2026-11-03"),
      ),
      payload: {
        headers: [{
          name: "Subject",
          value: id === "other" ? "November rota" : "Application for Cashier",
        }, {
          name: "From",
          value: id === "auto"
            ? "noreply@example.invalid"
            : "sender@example.invalid",
        }],
        parts: [{
          mimeType: "application/pdf",
          filename: "document.pdf",
          body: { size: 3, attachmentId: "part" },
        }],
      },
    });
  };
  return {
    calls,
    saved,
    requests,
    run: () =>
      poll({
        key: k.toString("base64"),
        clientId: "a",
        clientSecret: "b",
        siteList: denied ? [] : [{ id: site, mailbox }],
        rpc,
        remote,
      }),
  };
}
test("PDF, filters, cutoff, old receipt, two pages and replay", async () => {
  const f = build();
  assert.equal(await f.run(), true);
  assert.equal(await f.run(), true);
  assert.equal(f.saved.length, 1);
  const [d] = f.saved;
  assert.equal(d.key, "cv");
  assert.deepEqual(d.docs, [{ kind: "pdf", data: "YWJj" }]);
  assert.equal(d.review, true);
  assert.deepEqual(d.fields, {});
  assert.deepEqual(d.positions, ["Cashier"]);
  assert.equal(f.requests.some((x) => x.includes("/old?")), false);
  assert.equal(f.calls.filter((c) => c === "Page").length, 4);
});
for (const opt of ["foreign", "drift", "denied", "missing"]) {
  test("reject " + opt, async () => {
    const f = build({ [opt]: true });
    assert.equal(await f.run(), false);
    assert.equal(f.saved.length, 0);
    assert.ok(!f.calls.includes("Page"));
    if (opt === "denied" || opt === "drift") {
      assert.equal(f.requests.length, 0);
    }
    if (opt !== "denied") {
      assert.ok(f.calls.includes("Failure"));
    }
  });
}

function message(body, attachments = [], html = false) {
  return {
    id: "synthetic",
    internalDate: String(Date.parse("2026-12-03")),
    payload: {
      headers: [{ name: "Subject", value: "Application for Casino Dealer" }],
      parts: [{
        mimeType: html ? "text/html" : "text/plain",
        body: { data: Buffer.from(body).toString("base64url") },
      }, ...attachments],
    },
  };
}
const textCv = (text) => ({
  filename: "CV.txt", mimeType: "text/plain",
  body: { size: Buffer.byteLength(text), data: Buffer.from(text).toString("base64url") },
});
const noRemote = () => { throw Error("No attachment request expected"); };
test("keeps labelled phone in the profile and ignores quoted contact", async () => {
  const input = message(
    "<div>Mobile no. +255 700 123 456</div><blockquote>Phone: 0712 000 111</blockquote>",
    [textCv("Contact: +255 700 000 000")],
    true,
  );
  const candidate = await application(input, { mailbox: "hr@example.invalid" }, noRemote);
  assert.equal(candidate.fields.phone, "+255700123456");
  assert.equal(candidate.review, true);
  assert.equal(candidate.docs.length, 1);
});
test("uses an unambiguous CV contact and ignores referees", async () => {
  const input = message("Please see attached.", [
    textCv("Synthetic Applicant\nWhatsApp: 0700 123 456\nReferences:\nPhone: 0712 000 111"),
  ]);
  const candidate = await application(input, { mailbox: "hr@example.invalid" }, noRemote);
  assert.equal(candidate.fields.phone, "0700123456");
});
test("retains the application and files when the phone is ambiguous or the CV is unreadable", async () => {
  const ambiguous = await application(message("Mobile: +255 700 123 456 / +255 700 123 789", [
    textCv("Phone: 0700123456"),
  ]), { mailbox: "hr@example.invalid" }, noRemote);
  assert.equal(ambiguous.fields.phone, undefined);
  assert.equal(ambiguous.docs.length, 1);

  const bad = await application(message("References only", [{
    ...textCv("bad PDF"),
    filename: "cv.pdf",
    mimeType: "application/pdf",
  }]), { mailbox: "hr@example.invalid" }, noRemote, () => { throw Error("Corrupt PDF"); });
  assert.equal(bad.fields.phone, undefined);
  assert.equal(bad.docs[0].kind, "pdf");
});

test("Gmail intake reads a labelled CV name even when the email supplies the phone", async () => {
  const body = Buffer.from("Phone: +255712345678").toString("base64");
  const attachment = (name) => {
    const data = Buffer.from("document");
    return {filename:name, mimeType:"application/pdf", body:{size:data.length, data:data.toString("base64")}};
  };
  const input = {
    id:"cv", internalDate:String(Date.parse("2026-11-03")),
    payload:{
      headers:[{name:"Subject",value:"Application for Cashier"},{name:"From",value:"Someone Else <sender@example.invalid>"}],
      parts:[{mimeType:"text/plain",body:{data:body}},attachment("CV.pdf")],
    },
  };
  const context = {mailbox:"hr@example.invalid"};
  const get = () => assert.fail("Unexpected attachment request");
  const result = await application(input, context, get, async () => "Full name: Amina M’bala\nPhone: +255799999999");
  assert.deepEqual(result.fields,{name:"Amina M’bala",phone:"+255712345678"});
  assert.equal(result.review,true);
  assert.equal(result.docs.length,1);

  const missing = await application(input, context, get, async () => "Amina M’bala\nPosition: Cashier\nReferences:\nName: John Example");
  assert.equal(missing.fields.name,undefined);

  input.payload.parts.push(attachment("Second CV.pdf"));
  const texts = ["Name: Amina M’bala", "Jina kamili: Fatuma Mbele"];
  const conflicting = await application(input, context, get, async () => texts.shift());
  assert.equal(conflicting.fields.name,undefined);
});
