// SPDX-License-Identifier: Apache-2.0
// Server only. Authority for paid membership and the sole eligible Core address
// is the caller's Citrate Identity session. No browser-supplied wallet or flags.
import crypto from "node:crypto";
import { hybridFetch } from "./transport.mjs";

const MEMBERSHIP = "https://auth.citrate.ai/membership/commons";
const RPC = "https://rpc.citrate.ai";
const CHAIN = 40204;
const GENESIS = "0xe369690404ecbcaeeeca7e9706ee0398e25c8d35e49c9752ff3fa94fdcdff82e";
const CONTRACT = "0xb35848ea81b1070849641d382b6052b486c7ad3c";
// SHA-256 over decoded deployed MemberSBTv2 bytes at genesis. Changes require review.
const RUNTIME = "bc92061de816080a6dde0b32548db97b5947ba3cc6ed811008962574793298f8";
const word = value => value.toString(16).padStart(64, "0");
const now = () => BigInt(Math.floor(Date.now() / 1000));
const fresh = (at, time) => at >= time - 120n && at <= time + 30n;

function requireValid(ok) {
  if (!ok) throw new Error("Invalid membership evidence");
}

async function json(url, request, limit) {
  const response = await hybridFetch(url, {
    ...request, redirect: "error", credentials: "omit", cache: "no-store"
  });
  if (response.status !== 200 || !response.body) {
    await response.body?.cancel();
    throw new Error("Unavailable");
  }
  const chunks = [];
  let length = 0;
  for await (const part of response.body) {
    length += part.byteLength;
    requireValid(length <= limit);
    chunks.push(part);
  }
  return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks)));
}

async function liveToken(address) {
  // One bounded read per authorization decision. Keep issuer credentials,
  // account identifiers and proposal details out of every chain request.
  const signal = AbortSignal.timeout(8000);
  let sequence = 0;
  async function rpc(method, params) {
    const id = ++sequence;
    const envelope = await json(RPC, {
      method: "POST", signal,
      headers: { "content-type": "application/json", accept: "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id, method, params })
    }, method === "eth_getBlockByNumber" ? 1_048_576 : 65_536);
    requireValid(envelope?.jsonrpc === "2.0" && envelope.id === id &&
      !("error" in envelope) && "result" in envelope);
    return envelope.result;
  }

  const block = tag => rpc("eth_getBlockByNumber", [tag, false]);
  const [chain, genesis, head] = await Promise.all([
    rpc("eth_chainId", []), block("0x0"), block("latest")
  ]);
  requireValid(chain === "0x" + CHAIN.toString(16) && genesis?.number === "0x0" &&
    genesis.hash === GENESIS && typeof head?.number === "string" &&
    typeof head.timestamp === "string" && typeof head.hash === "string" &&
    /^0x[1-9a-f][0-9a-f]{0,15}$/.test(head.number) &&
    /^0x[1-9a-f][0-9a-f]{0,15}$/.test(head.timestamp) && /^0x[0-9a-f]{64}$/.test(head.hash));
  const at = BigInt(head.timestamp);
  requireValid(fresh(at, now()));
  const code = await rpc("eth_getCode", [CONTRACT, head.number]);
  requireValid(typeof code === "string" && /^0x(?:[a-fA-F0-9]{2})+$/.test(code) &&
    crypto.hash("sha256", Buffer.from(code.slice(2), "hex")) === RUNTIME);

  // The three read-only ABI calls all have a single static input word.
  const view = (selector, input) =>
    rpc("eth_call", [{ to: CONTRACT, data: selector + word(input) }, head.number]);
  const wallet = BigInt(address);
  const data = await view("0x3b4c9891", wallet); // memberOf(address)
  requireValid(typeof data === "string" && /^0x[0-9a-fA-F]{192}$/.test(data));
  const token = BigInt(data.slice(0, 66));
  const status = BigInt("0x" + data.slice(66, 130));
  const until = BigInt("0x" + data.slice(130));
  requireValid(status <= 0xffn && until <= 0xffffffffffffffffn);
  let eligible = token !== 0n && status === 1n && until > at;
  if (eligible) {
    const [owner, live] = await Promise.all([
      view("0x6352211e", token), // ownerOf(uint256)
      view("0x27507458", token)  // isLive(uint256)
    ]);
    requireValid(typeof owner === "string" && /^0x0{24}[0-9a-f]{40}$/.test(owner));
    requireValid(live === "0x" + word(0n) || live === "0x" + word(1n));
    eligible = owner === "0x" + word(wallet) && live === "0x" + word(1n);
  }
  // Negative decisions also require a confirmed and recent snapshot.
  const confirmed = await block(head.number);
  const checkedAt = now();
  requireValid(confirmed?.number === head.number && confirmed.hash === head.hash &&
    confirmed.timestamp === head.timestamp && fresh(at, checkedAt));
  if (!eligible || until <= checkedAt) return null;
  return { address, tokenId: token.toString(), chainId: CHAIN, contract: CONTRACT };
}

export async function memberStatus(accessToken, sub) {
  let address;
  try {
    requireValid(typeof accessToken === "string" && /^[!-~]{1,8192}$/.test(accessToken) &&
      typeof sub === "string" && /^[!-~]{1,255}$/.test(sub));
    const standing = await json(MEMBERSHIP, {
      method: "GET", signal: AbortSignal.timeout(10000),
      headers: { authorization: "Bearer " + accessToken, accept: "application/json" }
    }, 4096);
    requireValid(standing?.sub === sub && typeof standing.member === "boolean");
    if (!standing.member || standing.address === null) {
      requireValid(standing.address === null);
      return { member: standing.member, voter: null };
    }
    requireValid(typeof standing.address === "string" &&
      /^0x[0-9a-fA-F]{40}$/.test(standing.address) && BigInt(standing.address) !== 0n);
    address = standing.address.toLowerCase();
  } catch {
    throw Object.assign(new Error("Membership unavailable"), { status: 503 });
  }
  // A chain read failure removes voting permission. Payment is independently
  // verified by the issuer and suffices for submitting an intake draft.
  try {
    return { member: true, voter: await liveToken(address) };
  } catch {
    return { member: true, voter: null, unavailable: true };
  }
}
