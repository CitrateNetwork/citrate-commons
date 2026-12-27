// SPDX-License-Identifier: Apache-2.0
// Local UI development only. No database, identity provider or hosted-write routes.
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { pathToFileURL } from "node:url";
import { hybridFetch } from "./lib/transport.mjs";

const loopback = "127.0.0.1";
const endpoint = "https://citrate-commons.vercel.app/api/commons";
const assets = {
  "index.html": "text/html",
  "style.css": "text/css",
  "studio.css": "text/css",
  "mark.svg": "image/svg+xml",
  "orbit.svg": "image/svg+xml",
  "main.js": "text/javascript",
  "motion.js": "text/javascript",
  "loader.js": "text/javascript",
  "torus.js": "text/javascript",
  "format.js": "text/javascript",
  "studio.js": "text/javascript",
  "comms.js": "text/javascript",
  "community.js": "text/javascript",
  "community.css": "text/css",
  "forum.js": "text/javascript",
  "forum.css": "text/css",
  "profile.js": "text/javascript",
  "profile.css": "text/css",
};
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const idPattern =
  /^(?:CIT-[0-9]{4,8}|IDEA-[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})$/;
const permitted = new Map([
  ["list", ["offset"]],
  ["detail", ["id", "offset", "focus"]],
  ["forum", ["category", "q", "offset"]],
  ["topic", ["id", "offset", "focus"]],
  ["profile", ["id"]],
  ["radar", []],
  ["discussions", []],
]);

function publicRead(query) {
  const op = query.get("op");
  const allowed = permitted.get(op);
  if (!allowed) return null;
  for (const key of query.keys()) {
    if ((key !== "op" && !allowed.includes(key)) || query.getAll(key).length !== 1) return null;
  }
  // Reconstruct every field from validated values, never proxy the raw URL.
  const remote = new URL(endpoint);
  remote.searchParams.set("op", op);
  if (op === "detail") {
    const id = query.get("id");
    if (!idPattern.test(id)) return null;
    remote.searchParams.set("id", id);
  }
  if (op === "profile" || op === "topic") {
    const id = query.get("id");
    if (!uuid.test(id)) return null;
    remote.searchParams.set("id", id);
  }
  if (query.has("focus")) {
    const focus = query.get("focus");
    if (!uuid.test(focus)) return null;
    remote.searchParams.set("focus", focus);
  }
  if (op === "forum") {
    const category = query.get("category");
    const q = query.get("q");
    if (category && !["General", "Research", "Development", "Governance", "Support"].includes(category)) return null;
    if (q && (q.length > 120 || /[\p{Cc}\p{Cs}\u2028\u2029]/u.test(q))) return null;
    if (category) remote.searchParams.set("category", category);
    if (q) remote.searchParams.set("q", q);
  }
  if (query.has("offset")) {
    const offset = query.get("offset");
    if (!/^(0|[1-9][0-9]{0,4}|100000)$/.test(offset)) return null;
    remote.searchParams.set("offset", offset);
  }
  return remote;
}

async function readPublic(fetcher, remote) {
  const response = await fetcher(remote, {
    method: "GET",
    credentials: "omit",
    redirect: "error",
    signal: AbortSignal.timeout(20000),
    headers: { Accept: "application/json" },
  });
  const maximum = 2 * 1024 * 1024;
  if (
    response.status !== 200 ||
    !response.body ||
    response.redirected ||
    !/^application\/json(?:;|$)/i.test(response.headers.get("content-type") || "") ||
    Number(response.headers.get("content-length")) > maximum
  ) {
    await response.body?.cancel();
    return { status: response.status === 404 ? 404 : 502, error: "Public data unavailable." };
  }
  let total = 0;
  const parts = [];
  for await (const part of response.body) {
    total += part.length;
    if (total > maximum) throw new Error("Response too large");
    parts.push(part);
  }
  const data = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(parts)));
  return { status: 200, data };
}

export async function createLocalServer({
  directory = new URL("./public/", import.meta.url),
  fetcher = hybridFetch,
} = {}) {
  const files = new Map();
  for (const [name, type] of Object.entries(assets)) {
    const bytes = await readFile(new URL(name, directory));
    files.set("/" + name, { type, bytes });
  }
  files.set("/", files.get("/index.html"));
  const server = createServer(async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Referrer-Policy", "no-referrer");
    res.setHeader("Cross-Origin-Resource-Policy", "same-origin");
    res.setHeader(
      "Content-Security-Policy",
      "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self'; font-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'",
    );
    function send(status, data) {
      res.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
      res.end(JSON.stringify(data));
    }
    const host = loopback + ":" + req.socket.localPort;
    const headers = req.headersDistinct;
    if (
      headers.host?.length !== 1 ||
      req.headers.host !== host ||
      (headers.origin && (headers.origin.length !== 1 || req.headers.origin !== "http://" + host))
    ) {
      return send(403, { error: "Use the local loopback address." });
    }
    if (req.method !== "GET") {
      res.setHeader("Allow", "GET");
      return send(405, { error: "The local preview is read-only." });
    }
    const asset = files.get(req.url);
    if (asset) {
      res.writeHead(200, { "Content-Type": asset.type + "; charset=utf-8" });
      return res.end(asset.bytes);
    }
    if (req.url === "/auth/login") {
      res.writeHead(303, { Location: "https://commons.citrate.ai/auth/login" });
      return res.end();
    }
    if (!req.url.startsWith("/api/commons?") || req.url.length > 1536 || req.url.includes("#")) {
      return send(404, { error: "Unknown route." });
    }
    const query = new URLSearchParams(req.url.slice("/api/commons?".length));
    if (query.size === 1 && query.get("op") === "session") return send(200, { user: null });
    const remote = publicRead(query);
    if (!remote) return send(400, { error: "Invalid public request." });
    try {
      const result = await readPublic(fetcher, remote);
      return send(result.status, result.error ? { error: result.error } : result.data);
    } catch {
      return send(502, { error: "Could not load public data. Check the hosted service." });
    }
  });
  return server;
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  await import("./build.mjs");
  const server = await createLocalServer();
  server.listen(4185, loopback, () => {
    console.log("Citrate Commons · http://127.0.0.1:4185/");
    console.log("Read-only development preview. Signing in opens https://commons.citrate.ai.");
  });
}
