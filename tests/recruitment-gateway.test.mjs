import test from "node:test";
import assert from "node:assert/strict";
import { createDecipheriv, randomBytes, randomUUID } from "node:crypto";
import { entry } from "../supabase/functions/recruitment/gateway.mjs";
const base = "https://synthetic.supabase.co",
  slug = "arusha",
  id = randomUUID(),
  generation = randomUUID(),
  key = randomBytes(32).toString("base64");
const origin = "https://arusha.casinosystem.app",
  mailbox = "hr.arusha@example.invalid",
  mount = base + "/functions/v1/recruitment/";
const scope = "https://www.googleapis.com/auth/gmail.readonly";
function build(opts = {}) {
  const ticket = randomUUID();
  let used = false, fromGoogle = 0, stored = "";
  const h = entry({
    base,
    siteList: [{ id, slug, mailbox }],
    key,
    clientId: "synthetic-client",
    clientSecret: "demo",
    enabled: opts.off !== true,
    async call(op, d) {
      if (op === "Sites") return [];
      if (d.ticket !== ticket || used) throw Error();
      if (op === "Begin") {
        return {
          site: id,
          mailbox: opts.mismatch ? "hr.mbeya@example.invalid" : mailbox,
          generation,
          manager: opts.manager ?? true,
        };
      }
      if (op === "Finish") {
        assert.equal(d.mailbox, mailbox);
        used = true;
        stored = d.sealed;
        return true;
      }
      throw Error();
    },
    async remote(url, p) {
      assert.equal(p.redirect, "error");
      fromGoogle++;
      if (url === "https://oauth2.googleapis.com/token") {
        assert.equal(p.body.get("redirect_uri"), mount + "callback");
        return Response.json({
          access_token: "temporary",
          refresh_token: "synthetic-refresh",
          scope: opts.additional ? scope + " unexpected" : scope,
        });
      }
      assert.equal(
        url,
        "https://gmail.googleapis.com/gmail/v1/users/me/profile",
      );
      return Response.json({
        emailAddress: opts.wrong ? "hr.dodoma@example.invalid" : mailbox,
      });
    },
  });
  const req = (p, init) => h(new Request(mount + p, init));
  const ready = (site = id, url = origin) =>
    req("ready", { method: "POST", body: site, headers: { Origin: url } });
  const connect = () => req("connect?ticket=" + ticket);
  const callback = (cookie = "", suffix = "") =>
    req("callback?state=" + ticket + "&code=synthetic" + suffix, {
      headers: { cookie },
    });
  return {
    ready,
    connect,
    callback,
    stored: () => stored,
    calls: () => fromGoogle,
  };
}
const cookie = (r) => r.headers.get("set-cookie").split(";")[0];
test("inactive worker cannot start connections", async () => {
  const d = build({ off: true });
  assert.equal((await (await d.ready()).json()).ready, false);
  assert.equal((await d.connect()).status, 404);
});
test("exact origin and site match only", async () => {
  const d = build();
  assert.equal((await (await d.ready()).json()).ready, true);
  assert.equal((await (await d.ready(randomUUID())).json()).ready, false);
  assert.equal((await d.ready(id, origin + ".invalid")).status, 403);
  assert.equal((await build({ mismatch: true }).connect()).status, 400);
});
test("missing or foreign cookie, duplicate state cannot exchange a code", async () => {
  let d = build(), other = build();
  assert.equal((await d.callback()).status, 400);
  assert.equal((await d.callback(cookie(await other.connect()))).status, 400);
  assert.equal(
    (await d.callback(cookie(await d.connect()), "&state=" + randomUUID()))
      .status,
    400,
  );
  assert.equal(d.calls(), 0);
});
for (const option of ["wrong", "additional"]) {
  test("reject " + option + " without saving", async () => {
    const d = build({ [option]: true });
    assert.equal((await d.callback(cookie(await d.connect()))).status, 400);
    assert.equal(d.stored(), "");
  });
}
for (const manager of [true, false]) {
  test(
    "role return, PKCE, encrypted token and replay, manager=" + manager,
    async () => {
      const d = build({ manager }), r = await d.connect();
      assert.equal(r.status, 302);
      const login = new URL(r.headers.get("location"));
      assert.equal(login.origin, "https://accounts.google.com");
      assert.equal(login.searchParams.get("code_challenge_method"), "S256");
      assert.equal(login.searchParams.get("scope"), scope);
      assert.equal(login.searchParams.get("redirect_uri"), mount + "callback");
      const c = cookie(r), ok = await d.callback(c);
      assert.equal(ok.status, 303);
      assert.equal(
        ok.headers.get("location"),
        origin + "/staff/master?view=" + (manager ? "inbox" : "candidates"),
      );
      assert.equal((await d.callback(c)).status, 400);
      assert.equal(d.calls(), 2);
      const b = Buffer.from(d.stored(), "base64"),
        cipher = createDecipheriv(
          "aes-256-gcm",
          Buffer.from(key, "base64"),
          b.subarray(0, 12),
        );
      cipher.setAAD(Buffer.from(JSON.stringify([id, generation, mailbox])));
      cipher.setAuthTag(b.subarray(-16));
      assert.equal(
        Buffer.concat([cipher.update(b.subarray(12, -16)), cipher.final()])
          .toString(),
        "synthetic-refresh",
      );
    },
  );
}

test("unconfigured Edge entry fails closed", async () => {
  let serve;
  globalThis.Deno = {
    env: { get: () => undefined },
    serve: (handler) => {
      serve = handler;
    },
  };
  try {
    await import("../supabase/functions/recruitment/index.ts");
    assert.equal((await serve(new Request(mount + "ready"))).status, 503);
  } finally {
    delete globalThis.Deno;
  }
});
