// SPDX-License-Identifier: Apache-2.0
import { timingSafeEqual } from "node:crypto";
export const ORIGIN = "https://commons.citrate.ai";
export const requireStatus = (ok, status) => {
  if (!ok) throw Object.assign(new Error("Request rejected"), { status });
};
export function requireHeaders(headers) {
  requireStatus(
    headers.host === "commons.citrate.ai" &&
      headers.origin === ORIGIN &&
      (!headers["sec-fetch-site"] || headers["sec-fetch-site"] === "same-origin"),
    403,
  );
  requireStatus(/^application\/json(;\s*charset=utf-8)?$/i.test(headers["content-type"] || ""), 415);
  const csrf = headers["x-commons-csrf"];
  requireStatus(typeof csrf === "string" && /^[A-Za-z0-9_-]{43}$/.test(csrf), 403);
}
export function requirePost(headers, secret) {
  requireHeaders(headers);
  requireSession(headers, secret);
}
// A tab authenticated as A must never display B's private data after an account switch.
export function requireSession(headers, secret) {
  requireStatus(
    typeof headers["x-commons-csrf"] === "string" &&
      /^[A-Za-z0-9_-]{43}$/.test(headers["x-commons-csrf"]) &&
      typeof secret === "string" &&
      /^[A-Za-z0-9_-]{43}$/.test(secret) &&
      timingSafeEqual(Buffer.from(secret), Buffer.from(headers["x-commons-csrf"])),
    403,
  );
}
