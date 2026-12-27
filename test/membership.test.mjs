// SPDX-License-Identifier: Apache-2.0
import { test } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { memberStatus } from "../lib/membership.mjs";

const issuer = "https://auth.citrate.ai/membership/commons";
const sub = "identity-subject";
const bearer = "issuer-test-token";
const address = "0x" + "ca".repeat(20);
const contract = "0xb35848ea81b1070849641d382b6052b486c7ad3c";
const token = 2n ** 255n + 54321n;
const word = n => n.toString(16).padStart(64, "0");
const base = { sub, member: true, address };
const submitOnly = { member: true, voter: null };
const check = () => memberStatus(bearer, sub);

function service(t) {
  const timestamp = BigInt(Math.floor(Date.now() / 1000));
  const head = { number: "0x9", hash: "0x" + "ab".repeat(32), timestamp: "0x" + timestamp.toString(16) };
  const state = {
    identity: () => Response.json(base),
    chain: "0x9d0c",
    genesis: { number: "0x0", hash: "0xe369690404ecbcaeeeca7e9706ee0398e25c8d35e49c9752ff3fa94fdcdff82e" },
    head, confirmed: { ...head }, runtime: "0xabcdef",
    member: "0x" + word(token) + word(1n) + word(timestamp + 600n),
    owner: "0x" + word(BigInt(address)), live: "0x" + word(1n),
    envelope: x => x,
    calls: []
  };
  // Keep the deployed bytecode out of the test distribution. Stand in only for
  // the digest of this three-byte fixture. All other inputs use the real hash.
  const hash = crypto.hash;
  t.mock.method(crypto, "hash", (algorithm, bytes) =>
    algorithm === "sha256" && bytes.toString("hex") === "abcdef" ?
      "bc92061de816080a6dde0b32548db97b5947ba3cc6ed811008962574793298f8" :
      hash(algorithm, bytes));
  t.mock.method(globalThis, "fetch", async (url, options) => {
    state.calls.push({ url, options });
    if (url === issuer) return state.identity();
    const { id, method, params } = JSON.parse(options.body);
    let result;
    if (method === "eth_chainId") result = state.chain;
    if (method === "eth_getBlockByNumber") {
      result = { "0x0": state.genesis, latest: state.head, "0x9": state.confirmed }[params[0]];
    }
    if (method === "eth_getCode") result = state.runtime;
    if (method === "eth_call") {
      result = {
        ["0x3b4c9891" + word(BigInt(address))]: state.member,
        ["0x6352211e" + word(token)]: state.owner,
        ["0x27507458" + word(token)]: state.live
      }[params[0].data];
    }
    return Response.json(state.envelope({ jsonrpc: "2.0", id, result }));
  });
  return state;
}

test("full-width token, canonical ownership and one confirmed block, no credentials on chain", async t => {
  const s = service(t);
  s.identity = () => Response.json({ ...base, address: address.toUpperCase().replace("0X", "0x"), extra: "discard" });
  assert.deepEqual(await check(), {
    member: true, voter: { address, tokenId: token.toString(), chainId: 40204, contract }
  });
  assert.equal(s.calls.length, 9);
  for (const { url, options } of s.calls) {
    assert.equal(options.redirect, "error");
    assert.equal(options.credentials, "omit");
    assert.equal(options.cache, "no-store");
    assert.ok(options.signal instanceof AbortSignal);
    if (url === issuer) {
      assert.equal(options.method, "GET");
      assert.equal(options.headers.authorization, "Bearer " + bearer);
      continue;
    }
    assert.equal(url, "https://rpc.citrate.ai");
    assert.equal(options.method, "POST");
    assert.equal(options.headers.authorization, undefined);
    assert.doesNotMatch(JSON.stringify(options), /identity-subject|issuer-test-token/);
    const { method, params } = JSON.parse(options.body);
    if (method === "eth_getCode") assert.deepEqual(params, [contract, "0x9"]);
    if (method === "eth_call") {
      assert.equal(params[0].to, contract);
      assert.equal(params[1], "0x9");
    }
  }
  s.identity = () => Response.json({ sub, member: false, address: null });
  assert.deepEqual(await check(), { member: false, voter: null });
  assert.equal(s.calls.length, 10);
});

test("never accepts another identity, unbound claims or an authorization outage", async t => {
  const s = service(t);
  for (const fields of [{ sub: "wrong" }, { member: "true" }, { address: undefined },
    { address: "0x" + "0".repeat(40) }, { address: address + " " }, { member: false }]) {
    s.identity = () => Response.json({ ...base, ...fields });
    await assert.rejects(check(), { status: 503, message: "Membership unavailable" });
  }
  for (const reply of [
    () => { throw new Error(bearer); },
    () => new Response("bad JSON"),
    () => Response.json(base, { status: 403 }),
    () => Response.json({ ...base, text: "a".repeat(4096) })
  ]) {
    s.identity = reply;
    await assert.rejects(check(), { status: 503, message: "Membership unavailable" });
  }
  s.identity = () => Response.json({ ...base, address: null });
  assert.deepEqual(await check(), submitOnly);
  assert.ok(s.calls.every(call => call.url === issuer));
});

test("bad credentials never leave the process", async t => {
  const s = service(t);
  for (const args of [["", sub], ["abc\n", sub], [bearer, ""], [bearer, undefined], [null, null]]) {
    await assert.rejects(memberStatus(...args), { status: 503 });
  }
  assert.equal(s.calls.length, 0);
});

test("rejects unminted, expired, lapsed, suspended, misbound and malformed attestations", async t => {
  const s = service(t);
  const original = s.member;
  const at = BigInt(s.head.timestamp);
  for (const [id, status, until] of [
    [0n, 1n, at + 60n], [token, 0n, at + 60n], [token, 2n, at + 60n],
    [token, 3n, at + 60n], [token, 1n, at]
  ]) {
    s.member = "0x" + word(id) + word(status) + word(until);
    assert.deepEqual(await check(), submitOnly);
  }
  for (const data of ["0x", original + "0", original.slice(0, -1), "0x" + "g".repeat(192),
    "0x" + word(token) + word(256n) + word(at + 60n),
    "0x" + word(token) + word(1n) + word(2n ** 64n)]) {
    s.member = data;
    assert.deepEqual(await check(), { ...submitOnly, unavailable: true });
  }
  s.member = original;
  s.owner = "0x" + word(987n);
  assert.deepEqual(await check(), submitOnly);
  s.owner = "0x" + word(BigInt(address));
  s.live = "0x" + word(0n);
  assert.deepEqual(await check(), submitOnly);
});

test("malformed address or Boolean words make voting unavailable", async t => {
  const s = service(t);
  for (const [key, value] of [
    ["owner", null], ["owner", [s.owner]], ["owner", address], ["owner", "0x" + word(2n ** 160n)],
    ["owner", "0x" + "g".repeat(64)], ["live", null], ["live", [s.live]], ["live", true],
    ["live", "0x1"], ["live", "0x" + word(2n)]
  ]) {
    const previous = s[key];
    s[key] = value;
    assert.deepEqual(await check(), { ...submitOnly, unavailable: true });
    s[key] = previous;
  }
});

test("a missing confirmation cannot establish ineligibility either", async t => {
  const s = service(t);
  s.confirmed = null;
  s.live = "0x" + word(0n);
  assert.deepEqual(await check(), { ...submitOnly, unavailable: true });
  s.member = "0x" + word(0n).repeat(3);
  assert.deepEqual(await check(), { ...submitOnly, unavailable: true });
});

test("a stale tip during confirmation differs from a credential expiring during confirmation", async t => {
  const s = service(t);
  const at = BigInt(s.head.timestamp);
  let elapsed = 0n;
  t.mock.method(Date, "now", () => Number(at + elapsed) * 1000);
  s.envelope = result => {
    if (result.result === s.confirmed) elapsed = 121n;
    return result;
  };
  assert.deepEqual(await check(), { ...submitOnly, unavailable: true });
  elapsed = 0n;
  s.member = "0x" + word(token) + word(1n) + word(at + 1n);
  s.envelope = result => {
    if (result.result === s.confirmed) elapsed = 1n;
    return result;
  };
  assert.deepEqual(await check(), submitOnly);
});

test("network, deployment, time, envelope and block replacement failures preserve only submission", async t => {
  const s = service(t);
  for (const [key, value] of [
    ["chain", "0x1"], ["genesis", { ...s.genesis, hash: s.head.hash }],
    ["runtime", "0x6000"], ["envelope", x => ({ ...x, id: 99999 })],
    ["envelope", x => ({ ...x, error: { code: 400 } })],
    ["envelope", () => { throw new Error("network"); }],
    ["confirmed", null], ["confirmed", { ...s.head, number: "0x8" }],
    ["confirmed", { ...s.head, timestamp: "0x100" }], ["confirmed", { ...s.head, hash: s.genesis.hash }],
    ["head", { ...s.head, timestamp: "0x100" }],
    ["head", { ...s.head, timestamp: "0xffffffffffff" }]
  ]) {
    const previous = s[key];
    s[key] = value;
    assert.deepEqual(await check(), { ...submitOnly, unavailable: true });
    s[key] = previous;
  }
});
