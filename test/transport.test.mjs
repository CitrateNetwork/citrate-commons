// SPDX-License-Identifier: Apache-2.0
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { once } from "node:events";
import { createServer } from "node:https";
import { test } from "node:test";
import { Agent } from "undici";
import { hybridFetch, hybridTLS } from "../lib/transport.mjs";
import { connect } from "../lib/store.mjs";

test("service calls are HTTPS only and enforce the dispatcher despite conflicting input", async (t) => {
  const requests = [];
  t.mock.method(globalThis, "fetch", async (url, options) => requests.push({ url, options }));
  for (const url of [
    "http://auth.citrate.ai/", "https://auth.citrate.ai.invalid", "https://auth.citrate.ai:8443",
    "https://127.0.0.1", "https://user@rpc.citrate.ai", "https://github.com",
  ]) assert.throws(() => hybridFetch(url), /Unsupported service/);
  assert.equal(requests.length, 0);
  for (const url of ["https://auth.citrate.ai/me", "https://rpc.citrate.ai", "https://ethereum-magicians.org/latest.rss"]) {
    await hybridFetch(url, { dispatcher: {}, redirect: "follow", credentials: "include" });
  }
  for (const { options } of requests) {
    assert.equal(options.redirect, "error");
    assert.equal(options.credentials, "omit");
    assert.ok(options.dispatcher instanceof Agent);
    assert.equal(options.dispatcher, requests[0].options.dispatcher);
  }
});

test("the production store rejects non-Neon and unmarked loopback targets", async () => {
  for (const url of ["postgresql://127.0.0.1/commons", "postgresql://localhost/commons",
    "postgresql://neon.tech.invalid/commons", "http://service.neon.tech/commons"]) {
    assert.throws(() => connect(url), { status: 503 });
  }
  const db = connect("postgresql://test.neon.tech/commons?sslmode=disable");
  try {
    assert.deepEqual(db.options.ssl, { ...hybridTLS, servername: "test.neon.tech" });
    assert.equal(db.options.ssl.rejectUnauthorized, true);
  } finally {
    await db.end();
  }
});

test("TLS 1.3 accepts the hybrid group and refuses classical-only peers before HTTP", async (t) => {
  // A disposable self-signed transport fixture. Its key is never written to disk.
  const pem = execFileSync("openssl", [
    "req", "-x509", "-newkey", "ec", "-pkeyopt", "ec_paramgen_curve:secp384r1", "-nodes",
    "-days", "1", "-subj", "/CN=localhost", "-addext", "subjectAltName=IP:127.0.0.1",
    "-keyout", "-", "-out", "-",
  ], { stdio: ["ignore", "pipe", "ignore"], encoding: "utf8" });
  const cert = pem.match(/-----BEGIN CERTIFICATE-----[\s\S]+?-----END CERTIFICATE-----/)[0];
  const key = pem.match(/-----BEGIN PRIVATE KEY-----[\s\S]+?-----END PRIVATE KEY-----/)[0];
  const agent = new Agent({ connect: { ...hybridTLS, ca: cert }, connections: 1 });
  t.after(() => agent.destroy());
  let requests = 0;
  async function endpoint(group) {
    const server = createServer({ key, cert, ecdhCurve: group, minVersion: "TLSv1.3" }, (req, res) => {
      requests++;
      res.end(req.socket.getProtocol() + " " + req.socket.getCipher().standardName);
    });
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    t.after(() => { server.closeAllConnections(); server.close(); });
    return "https://127.0.0.1:" + server.address().port;
  }
  const get = (url, dispatcher) => fetch(url, { dispatcher, signal: AbortSignal.timeout(5000) });
  const hybrid = await endpoint("X25519MLKEM768");
  const classical = await endpoint("X25519");
  await assert.rejects(get(hybrid), /fetch failed/);
  await assert.rejects(get(classical, agent), /fetch failed/);
  assert.equal(requests, 0);
  const result = await get(hybrid, agent);
  assert.match(await result.text(), /^TLSv1\.3 TLS_(AES_256_GCM_SHA384|CHACHA20_POLY1305_SHA256)$/);
  assert.equal(requests, 1);
});
