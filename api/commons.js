// SPDX-License-Identifier: Apache-2.0
import { createHmac } from "node:crypto";
import { database, list, detail, personal, change } from "../lib/store.mjs";
import { authenticate, beginAuth, finishAuth, revokeAuth, clearAuth, clearFlow } from "../lib/auth.mjs";
import { ORIGIN, requireStatus as need, requirePost, requireHeaders, requireSession } from "../lib/access.mjs";
import { forum, topic } from "../lib/forum.mjs";
import { dashboard, profile } from "../lib/profile.mjs";
import { radar } from "../lib/radar.mjs";
import { discussions } from "../lib/discussions.mjs";
import { founding } from "../lib/founding.mjs";

// A precondition on the credential displayed at confirmation. Authority still
// comes from a fresh issuer and chain check, never from the browser.
function ballotBinding({ id, voter }, csrf) {
  if (!voter) return null;
  const { chainId, contract, address, tokenId } = voter;
  return createHmac("sha256", csrf)
    .update(JSON.stringify([id, chainId, contract, address, tokenId]))
    .digest("base64url");
}
const errors = {
  400: "Check the submitted fields.",
  401: "Please sign in again.",
  403: "This action requires current authorization.",
  404: "Not found.",
  405: "Method not allowed.",
  409: "This item or your account has changed. Refresh before trying again.",
  413: "Submission too large.",
  415: "JSON required.",
  429: "Too many requests. Try again later.",
  503: "A required service could not be reached.",
};
export default async function handle(req, res) {
  res.setHeader("Cache-Control", "private, no-store");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Referrer-Policy", "no-referrer");
  const send = (status, value) => {
    res.statusCode = status;
    res.setHeader("Content-Type", "application/json; charset=utf-8");
    res.end(JSON.stringify(value));
  };
  const redirect = (path, cookies) => {
    res.statusCode = 303;
    res.setHeader("Location", path);
    res.setHeader("Set-Cookie", cookies);
    res.end();
  };
  const cookie = req.headers.cookie || "";
  try {
    const url = new URL(req.url, ORIGIN);
    const q = url.searchParams;
    need(new Set(q.keys()).size === q.size, 400);
    const path = url.pathname;
    // Vercel's rewrite preserves the original pathname or forwards the named operation.
    const op = path === "/auth/login" ? "login" : path === "/auth/callback" ? "callback" : q.get("op");
    need(["GET", "POST"].includes(req.method), 405);
    const id = q.get("id") || "";
    const offset = Number(q.get("offset") || 0);
    const focus = q.get("focus") || "";
    if (req.method === "GET") {
      if (op === "forum") return send(200, await forum(database(), {
        category: q.get("category") || "", q: q.get("q") || "", offset,
      }));
      if (op === "topic") return send(200, await topic(database(), id, offset, focus));
      if (op === "profile") return send(200, await profile(database(), id));
      if (op === "list") return send(200, await list(database(), offset));
      if (op === "detail") {
        const p = await detail(database(), id, offset, focus);
        const edition = founding.find((f) => f.id === p.id);
        return send(200, { ...p, references: edition?.references || [] });
      }
      if (op === "radar") return send(200, await radar());
      if (op === "discussions") return send(200, await discussions());
      need(["login", "callback", "session", "personal", "dashboard"].includes(op), 404);
      need(req.headers.host === "commons.citrate.ai", 403);
      if (op === "login") {
        need(!req.headers.origin || req.headers.origin === ORIGIN, 403);
        const auth = await beginAuth(ORIGIN);
        return redirect(auth.url, [auth.cookie]);
      }
      if (op === "callback") {
        try {
          url.pathname = "/auth/callback";
          const auth = await finishAuth(ORIGIN, url, cookie);
          return redirect("/#signed-in", [auth.cookie, auth.clear]);
        } catch {
          return redirect("/#signin-error", [clearFlow()]);
        }
      }
      if (op === "session") {
        try {
          const { user, csrf } = await authenticate(cookie);
          const { login, member, voter } = user;
          return send(200, {
            user: { login, member, voter, unavailable: user.unavailable === true, binding: ballotBinding(user, csrf) },
            csrf,
          });
        } catch (e) {
          if (e.status === 401) return send(200, { user: null });
          throw e;
        }
      }
      const { user, csrf } = await authenticate(cookie, { checkMembership: false });
      requireSession(req.headers, csrf);
      if (op === "dashboard") return send(200, await dashboard(database(), user));
      return send(200, await personal(database(), id, user.id));
    }
    need(["submit", "comment", "vote", "logout", "profile", "topic", "reply"].includes(op), 404);
    requireHeaders(req.headers);
    need(Number(req.headers["content-length"] || 0) <= 32768, 413);
    if (typeof req.body === "string") need(Buffer.byteLength(req.body) <= 32768, 413);
    const { user, csrf } = await authenticate(cookie, {
      checkMembership: op === "submit" || op === "vote",
    });
    requirePost(req.headers, csrf);
    if (op === "logout") {
      res.setHeader("Set-Cookie", [clearAuth(), clearFlow()]);
      try {
        await revokeAuth(cookie);
      } catch {
        return send(200, { revoked: false });
      }
      return send(200, { revoked: true });
    }
    need(!process.env.COMMONS_READ_ONLY, 503);
    let data;
    try {
      if (req.body !== undefined) {
        data = typeof req.body === "string" ? JSON.parse(req.body) : req.body;
      } else {
        const chunks = [];
        let length = 0;
        for await (const c of req) {
          length += c.length;
          need(length <= 32768, 413);
          chunks.push(c);
        }
        data = JSON.parse(Buffer.concat(chunks).toString("utf8"));
      }
    } catch (e) {
      need(false, e.status === 413 ? 413 : 400);
    }
    need(data && Object.getPrototypeOf(data) === Object.prototype, 400);
    need(Buffer.byteLength(JSON.stringify(data)) <= 32768, 413);
    if (op === "vote") {
      need(!user.unavailable, 503);
      need(user.member === true && user.voter, 403);
      const { binding, ...vote } = data;
      need(binding === ballotBinding(user, csrf), 409);
      data = vote;
    }
    const receipt = await change(database(), op, user, data, req.headers["idempotency-key"]);
    return send(200, receipt);
  } catch (e) {
    const code = Object.hasOwn(errors, e.status) ? e.status : 503;
    return send(code, { error: errors[code] });
  }
}
