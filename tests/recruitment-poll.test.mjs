import test from "node:test";
import assert from "node:assert/strict";
import { createCipheriv, randomBytes, randomUUID } from "node:crypto";
import { poll } from "../supabase/functions/recruitment/poll.mjs";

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
