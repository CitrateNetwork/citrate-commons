// SPDX-License-Identifier: Apache-2.0
// Only public Atom metadata from the separate Commons repository.
import { SaxesParser } from "saxes";
import { Agent } from "undici";
import { hybridTLS } from "./transport.mjs";

const ATOM = "http://www.w3.org/2005/Atom";
const PATH = "/CitrateNetwork/citrate-commons/discussions";
const FEED = "https://github.com" + PATH + ".atom";
// Only the fixed anonymous public Atom feed has this compatibility policy.
// Do not send cookies, API keys, search strings or proposal identifiers here.
const feedDispatcher = new Agent({
  connect: { ...hybridTLS, ecdhCurve: "X25519MLKEM768:X25519" },
});
const FEED_ID = "tag:github.com,2008:" + PATH;
const THREAD = /^https:\/\/github\.com\/CitrateNetwork\/citrate-commons\/discussions\/[1-9][0-9]{0,19}$/;
const MAX_BYTES = 1_048_576;
const UNAVAILABLE = Object.freeze({ state: "unavailable", checked: null, items: Object.freeze([]) });
function invalid() {
  throw new Error("Invalid discussions feed");
}

// Validate the calendar day before parsing so February 30 cannot roll over into March.
function timestamp(value) {
  const match =
    /^(\d{4})-(\d\d)-(\d\d)T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,9})?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/.exec(
      value,
    );
  if (!match) return;
  const [, year, month, day] = match;
  if (
    +year < 2008 ||
    +month < 1 ||
    +month > 12 ||
    +day < 1 ||
    +day > new Date(Date.UTC(+year, +month, 0)).getUTCDate()
  )
    return;
  const date = new Date(value);
  if (date.getUTCFullYear() <= 9999) return date.toISOString();
}

function project(xml) {
  const parser = new SaxesParser({ xmlns: true });
  const items = [],
    links = new Set();
  let depth = 0,
    id,
    entry,
    field,
    hasEntries = false;
  parser.on("xmldecl", ({ encoding }) => {
    if (encoding && !/^utf-8$/i.test(encoding)) invalid();
  });
  parser.on("doctype", invalid);
  parser.on("error", invalid);
  parser.on("opentag", ({ uri, local, attributes }) => {
    if (++depth > 24) invalid();
    if (depth === 1 && (uri !== ATOM || local !== "feed")) invalid();
    if (field === "id") invalid();
    if (field) entry.invalid = true;
    if (uri !== ATOM) return;
    if (depth === 2 && local === "id") {
      if (id !== undefined) invalid();
      id = "";
      field = "id";
    }
    if (depth === 2 && local === "entry" && items.length < 20) {
      hasEntries = true;
      entry = {};
    }
    // Never descend into a post's content, author or summary for metadata.
    if (!entry || depth !== 3) return;
    if (local === "title" || local === "updated") {
      if (Object.hasOwn(entry, local)) entry.invalid = true;
      if (local === "title" && (attributes.type?.value ?? "text") !== "text") entry.invalid = true;
      field = local;
      entry[field] = "";
    }
    if (local === "link" && (attributes.rel?.value ?? "alternate") === "alternate") {
      if (Object.hasOwn(entry, "url")) entry.invalid = true;
      entry.url = attributes.href?.value;
    }
  });
  function append(text) {
    if (field === "id") {
      if (id.length + text.length > 256) invalid();
      id += text;
    } else if (field && !entry.invalid) {
      if (entry[field].length + text.length > 4096) entry.invalid = true;
      else entry[field] += text;
    }
  }
  parser.on("text", append);
  parser.on("cdata", append);
  parser.on("closetag", () => {
    if (depth === 3 && entry) field = undefined;
    if (depth === 2) {
      field = undefined;
      if (entry && !entry.invalid) {
        const title = entry.title?.replace(/\s+/gu, " ").trim();
        const updated = timestamp(entry.updated?.trim());
        const url = entry.url;
        if (title && !/<[a-z!/?]/i.test(title) && updated && THREAD.test(url) && !links.has(url)) {
          links.add(url);
          items.push(Object.freeze({ title: Array.from(title).slice(0, 260).join(""), url, updated }));
        }
      }
      entry = undefined;
    }
    depth--;
  });
  parser.write(xml).close();
  // A real, empty Discussions board is a successful read.
  if (id?.trim() !== FEED_ID || (hasEntries && !items.length)) invalid();
  return Object.freeze(items);
}

async function refresh() {
  const response = await fetch(FEED, {
    dispatcher: feedDispatcher,
    redirect: "error",
    cache: "no-store",
    credentials: "omit",
    signal: AbortSignal.timeout(8000),
    headers: {
      "User-Agent": "CitrateCommons/0.1 (https://commons.citrate.ai/)",
      Accept: "application/atom+xml, application/xml",
    },
  });
  if (
    response.status !== 200 ||
    !response.body ||
    Number(response.headers.get("content-length")) > MAX_BYTES
  ) {
    await response.body?.cancel();
    invalid();
  }
  let size = 0;
  const chunks = [];
  for await (const part of response.body) {
    size += part.byteLength;
    if (size > MAX_BYTES) invalid();
    chunks.push(part);
  }
  const items = project(new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks)));
  return Object.freeze({ state: "live", checked: new Date(Date.now()).toISOString(), items });
}

let result = UNAVAILABLE,
  expires = 0,
  pending;

// Never serve an expired copy. A post may have been removed or made private.
export async function discussions() {
  if (Date.now() < expires) return result;
  pending ??= refresh()
    .catch(() => UNAVAILABLE)
    .then((value) => {
      result = value;
      expires = Date.now() + (value === UNAVAILABLE ? 30_000 : 300_000);
      return result;
    })
    .finally(() => {
      pending = undefined;
    });
  return pending;
}
