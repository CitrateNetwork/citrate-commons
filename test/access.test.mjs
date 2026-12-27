// SPDX-License-Identifier: Apache-2.0
import assert from "node:assert/strict";
import test from "node:test";
import { ORIGIN, requirePost } from "../lib/access.mjs";

const csrf = "x".repeat(43);
const valid = {
  host: "commons.citrate.ai",
  origin: "https://commons.citrate.ai",
  "sec-fetch-site": "same-origin",
  "content-type": "application/json",
  "x-commons-csrf": csrf,
};
const denied = (patch, status) =>
  assert.throws(() => requirePost({ ...valid, ...patch }, csrf), { status });

test("trusted writes require the exact HTTPS origin and canonical host", () => {
  assert.equal(ORIGIN, valid.origin);
  assert.doesNotThrow(() => requirePost(valid, csrf));
  for (const host of [undefined, valid.host + ":443", "www." + valid.host, valid.host + ".invalid"]) {
    denied({ host, "x-forwarded-host": valid.host }, 403);
  }
  for (const origin of [undefined, "null", "http://" + valid.host, ORIGIN + "/", ORIGIN + ".invalid"]) {
    denied({ origin, referer: ORIGIN }, 403);
  }
  for (const site of ["cross-site", "same-site", "none"]) denied({ "sec-fetch-site": site }, 403);
  assert.doesNotThrow(() => requirePost({ ...valid, "sec-fetch-site": undefined }, csrf));
});

test("only JSON and optional UTF-8 are accepted on authenticated writes", () => {
  for (const type of ["application/json;charset=utf-8", "APPLICATION/JSON; CHARSET=UTF-8"]) {
    assert.doesNotThrow(() => requirePost({ ...valid, "content-type": type }, csrf));
  }
  for (const type of [undefined, "text/plain", "multipart/form-data", "application/x-www-form-urlencoded",
    "application/json; charset=latin1", "application/json, text/plain"]) {
    denied({ "content-type": type }, 415);
  }
});

test("a single exact session CSRF value is mandatory", () => {
  for (const token of [undefined, null, 1, [csrf], "", csrf + ", " + csrf, csrf.slice(1),
    csrf + "x", csrf.slice(1) + "!", csrf.slice(1) + "y"]) {
    denied({ "x-commons-csrf": token }, 403);
  }
  for (const secret of [undefined, null, "", "y".repeat(43)]) {
    assert.throws(() => requirePost(valid, secret), { status: 403 });
  }
});
