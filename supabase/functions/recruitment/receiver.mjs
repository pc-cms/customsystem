import { Buffer } from "node:buffer";
import { createHash, createPublicKey, verify } from "node:crypto";
export function receiver(publicKey, expires, write) {
  const until = Date.parse(expires);
  const key = createPublicKey({
    key: Buffer.from(publicKey, "base64"),
    type: "spki",
    format: "der",
  });
  if (
    key.asymmetricKeyType !== "ed25519" || !Number.isFinite(until) ||
    until > Date.now() + 86400000
  ) throw Error("invalid limits");
  return async (req) => {
    const reply = (status, data = null) =>
      new Response(data === null ? null : JSON.stringify(data), {
        status,
        headers: {
          "Cache-Control": "no-store",
          "Content-Type": "application/json",
        },
      });
    try {
      const { pathname, search } = new URL(req.url);
      const a =
        /^\/(?:functions\/v1\/)?recruitment\/snapshot\/(put|verify|commit|clear)$/
          .exec(pathname)?.[1];
      if (!a || search || req.method !== "POST" || Date.now() > until) {
        return reply(404);
      }
      const read = (n) => req.headers.get("x-aru-" + n) ?? "";
      const b = read("batch"),
        ts = read("time"),
        fid = read("file"),
        part = read("part"),
        sig = read("signature"),
        sha = read("digest");
      if (
        !/^[0-9a-f]{64}$/.test(b) || !/^[0-9a-f]{64}$/.test(sha) ||
        !/^\d{13}$/.test(ts) || Math.abs(Date.now() - Number(ts)) > 90000 ||
        !/^\d{1,6}$/.test(fid) || !/^\d{1,2}$/.test(part) ||
        !/^[a-zA-Z0-9_-]{86}$/.test(sig)
      ) return reply(401);
      if (
        !verify(
          null,
          Buffer.from(["CMS-ARU-1", a, b, ts, fid, part, sha].join("\n")),
          key,
          Buffer.from(sig, "base64url"),
        )
      ) return reply(403);
      let size = 0;
      const chunks = [];
      if (req.body) {
        for await (const chunk of req.body) {
          size += chunk.length;
          if (size > 393216) return reply(413);
          chunks.push(chunk);
        }
      }
      const data = Buffer.concat(chunks);
      if (
        (a === "put") !== Boolean(size) ||
        createHash("sha256").update(data).digest("hex") !== sha
      ) return reply(400);
      const r = await write({
        op: a,
        b,
        fid: Number(fid),
        part: Number(part),
        content: data.toString("base64"),
      });
      return reply(
        200,
        Object.fromEntries(
          Object.entries(r).filter(([k, v]) =>
            (k === "sha" && v === sha) ||
            (k === "state" &&
              ["already_imported", "verified_rolled_back", "committed"]
                .includes(v)) ||
            (k === "cleared" && v === true) ||
            ([
              "people",
              "applications",
              "bytes",
              "documents",
              "events",
              "sources",
              "mail",
            ].includes(k) && Number.isSafeInteger(v))
          ),
        ),
      );
    } catch {
      return reply(409);
    }
  };
}
