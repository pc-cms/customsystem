import { equal } from "node:assert/strict";
import { createHmac, randomBytes } from "node:crypto";
import { receiver } from "../../supabase/functions/hikvision-events/handler.ts";
import { route } from "./worker.mjs";

Deno.test("TLS transport accepts synthetic Basic without storing an event", async () => {
  const directory = await Deno.makeTempDir({ prefix: "aru-hikvision-auth-" });
  const abort = new AbortController();
  let server: Deno.HttpServer<Deno.NetAddr> | undefined;
  let client: Deno.HttpClient | undefined;
  try {
    async function openssl(args: string[]) {
      const result = await new Deno.Command("openssl", {
        args,
        cwd: directory,
        stdout: "null",
        stderr: "piped",
      }).output();
      equal(result.success, true, new TextDecoder().decode(result.stderr));
    }
    await openssl(["req", "-new", "-x509", "-newkey", "rsa:2048", "-noenc", "-days", "1",
      "-subj", "/CN=Arusha isolated test CA", "-addext", "basicConstraints=critical,CA:true",
      "-keyout", "ca.key", "-out", "ca.pem"]);
    await openssl(["req", "-new", "-newkey", "rsa:2048", "-noenc", "-subj", "/CN=localhost",
      "-addext", "basicConstraints=critical,CA:false", "-addext", "subjectAltName=IP:127.0.0.1",
      "-addext", "extendedKeyUsage=serverAuth", "-keyout", "server.key", "-out", "server.csr"]);
    await openssl(["x509", "-req", "-in", "server.csr", "-CA", "ca.pem", "-CAkey", "ca.key",
      "-CAcreateserial", "-days", "1", "-copy_extensions", "copy", "-out", "server.pem"]);
    const ca = await Deno.readTextFile(directory + "/ca.pem");
    const cert = await Deno.readTextFile(directory + "/server.pem");
    const key = await Deno.readTextFile(directory + "/server.key");
    const temporaryPassword = crypto.randomUUID().replaceAll("-", "");
    const region = "eu-central-1";
    const hostname = "hik.arusha.casinosystem.app";
    const username = "aruhikvision";
    const gatewayKey = crypto.randomUUID().replaceAll("-", "").repeat(2);
    const firmwareKey = randomBytes(32);
    const firmwarePassword = randomBytes(12).toString("hex").slice(0, 16);
    const derivedPassword = createHmac("sha256", firmwareKey)
      .update(["hikvision-basic-v1", hostname, username, firmwarePassword].join("\n"))
      .digest("hex");
    let providerWrites = 0;
    const receive = receiver({
      region, approvedRegion: region, mode: "auth-only",
      exchange(device, event) {
        if (event) providerWrites++;
        return Promise.resolve(device.hostname === hostname
          && device.gatewayKey === gatewayKey && device.username === username
          && [temporaryPassword, derivedPassword].includes(device.password) ? "ready" : "unauthorized");
      },
    });
    server = Deno.serve({ hostname: "127.0.0.1", port: 0, cert, key, signal: abort.signal, onListen() {} }, receive);
    client = Deno.createHttpClient({ caCerts: [ca] });
    const url = "https://127.0.0.1:" + server.addr.port + "/functions/v1/hikvision-events";
    const request = (authorization?: string) => fetch(url, {
      method: "POST", body: "",
      headers: { "Content-Type": "application/json", "Content-Length": "0",
        "x-hikvision-host": "hik.arusha.casinosystem.app", "x-hikvision-gateway-key": gatewayKey,
        ...(authorization ? { Authorization: authorization } : {}) },
      client, redirect: "error",
    });
    const denied = await request();
    equal(denied.status, 401);
    equal(denied.headers.get("WWW-Authenticate"), 'Basic realm="Hikvision attendance"');
    await denied.arrayBuffer();
    const validated = await request("Basic " + btoa(username + ":" + temporaryPassword));
    equal(validated.status, 204);
    await validated.arrayBuffer();

    const workerEnv = {
      HIKVISION_HOST: hostname, HIKVISION_PROJECT_ORIGIN: "https://abcdefghijklmnopqrst.supabase.co",
      HIKVISION_REGION: region, HIKVISION_GATEWAY_KEY: gatewayKey,
      HIKVISION_FIRMWARE_HMAC_KEY: firmwareKey.toString("hex"), HIKVISION_MODE: "auth-only",
    };
    const workerPost = (password: string, body?: string) => new Request("https://" + hostname + "/api/hikvision/events", {
      method: "POST", headers: { Authorization: "Basic " + btoa(username + ":" + password) }, body,
    });
    let edgeCalls = 0;
    const send: typeof fetch = (_origin, init) => {
      edgeCalls++;
      return fetch(url, { ...init, client });
    };
    equal((await route(workerPost(firmwarePassword), workerEnv, send)).status, 204);
    const wrongPassword = (firmwarePassword[0] === "A" ? "B" : "A") + firmwarePassword.slice(1);
    equal((await route(workerPost(wrongPassword), workerEnv, send)).status, 401);
    equal((await route(workerPost(firmwarePassword.slice(1)), workerEnv, send)).status, 401);
    equal((await route(workerPost(firmwarePassword), { ...workerEnv, HIKVISION_FIRMWARE_HMAC_KEY: gatewayKey }, send)).status, 503);
    equal((await route(workerPost(firmwarePassword, '{"synthetic":true}'), workerEnv, send)).status, 503);
    equal(edgeCalls, 2);
    equal(providerWrites, 0);
  } finally {
    client?.close();
    abort.abort();
    if (server) await server.finished;
    await Deno.remove(directory, { recursive: true });
  }
});
