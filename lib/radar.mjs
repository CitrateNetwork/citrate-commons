// SPDX-License-Identifier: Apache-2.0
// Public metadata from one fixed Discourse RSS 2.0 feed. Never import descriptions or images.
import { SaxesParser } from "saxes";

import { hybridFetch } from "./transport.mjs";
const FEED = "https://ethereum-magicians.org/latest.rss";
const INTERVAL = 15 * 60_000;
const MAX_BYTES = 1_048_576;
const MAX_ITEMS = 90;
const FIELDS = new Set(["title", "category", "pubDate", "link", "guid"]);
const TOPIC = /^https:\/\/ethereum-magicians\.org\/t\/(?:[A-Za-z0-9_-]+\/)?[1-9][0-9]*\/?$/;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const bad = () => {
  throw new Error("Invalid radar feed");
};

// The source emits RFC 822 dates with a four-digit year. Reject normalization
// of nonexistent calendar dates and invalid offsets before UTC conversion.
function published(value) {
  if (!value || value.length > 80) return;
  const m =
    /^(?:(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun), )?(\d{1,2}) ([A-Z][a-z]{2}) (\d{4}) ([01]\d|2[0-3]):([0-5]\d):([0-5]\d) (?:GMT|UTC|([+-])([01]\d|2[0-3])([0-5]\d))$/.exec(
      value,
    );
  if (!m) return;
  const [, day, mon, year, hh, mm, ss, sign, zoneH = 0, zoneM = 0] = m;
  const month = MONTHS.indexOf(mon);
  if (month < 0 || Number(year) < 1900) return;
  const local = new Date(Date.UTC(+year, month, +day, +hh, +mm, +ss));
  if (local.getUTCMonth() !== month) return;
  const utc = new Date(+local - (sign === "-" ? -1 : 1) * (+zoneH * 60 + +zoneM) * 60_000);
  if (utc.getUTCFullYear() <= 9999) return utc.toISOString();
}

function project(xml) {
  const parser = new SaxesParser({ xmlns: false });
  const items = [],
    links = new Set(),
    guids = new Set();
  let depth = 0,
    count = 0,
    channel = false,
    item,
    field;
  parser.on("xmldecl", (declaration) => {
    if (declaration.encoding && !/^utf-8$/i.test(declaration.encoding)) bad();
  });
  parser.on("doctype", bad);
  parser.on("error", bad);
  parser.on("opentag", ({ name, attributes }) => {
    if (++depth > 24) bad();
    if (depth === 1 && (name !== "rss" || attributes.version !== "2.0")) bad();
    if (depth === 2) channel = name === "channel";
    if (channel && depth === 3 && name === "item" && ++count <= MAX_ITEMS) {
      item = Object.create(null);
    }
    if (item && depth === 4 && FIELDS.has(name)) {
      if (Object.hasOwn(item, name)) item.invalid = true;
      field = name;
      item[name] = "";
    }
    if (field && depth > 4) item.invalid = true;
  });
  function append(text) {
    if (field && !item.invalid) {
      if (item[field].length + text.length > 4096) item.invalid = true;
      else item[field] += text;
    }
  }
  parser.on("text", append);
  parser.on("cdata", append);
  parser.on("closetag", () => {
    if (depth === 4) field = undefined;
    if (depth === 3 && item) {
      const { title, category, link, guid, pubDate, invalid } = item;
      item = undefined;
      const date = published(pubDate?.trim());
      const url = link?.trim();
      const id = guid?.trim();
      const label = title?.replace(/\s+/g, " ").trim();
      if (
        !invalid &&
        date &&
        id &&
        id.length <= 512 &&
        label &&
        url &&
        TOPIC.test(url) &&
        !links.has(url) &&
        !guids.has(id)
      ) {
        links.add(url);
        guids.add(id);
        items.push(
          Object.freeze({
            title: label.slice(0, 260),
            category: category?.trim().slice(0, 80) || "General",
            url,
            date,
            guid: id,
          }),
        );
      }
    }
    if (depth === 2) channel = false;
    depth--;
  });
  parser.write(xml).close();
  if (!items.length) bad();
  return Object.freeze(items);
}

async function read(response) {
  if (
    response.status !== 200 ||
    !response.body ||
    Number(response.headers.get("content-length")) > MAX_BYTES
  ) {
    await response.body?.cancel();
    bad();
  }
  const bytes = [];
  let size = 0;
  for await (const part of response.body) {
    size += part.length;
    if (size > MAX_BYTES) bad();
    bytes.push(part);
  }
  const xml = new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(bytes));
  return project(xml);
}

let result = Object.freeze({ state: "unavailable", checked: null, items: Object.freeze([]) });
let validators = {},
  expires = 0,
  failures = 0,
  pending;
async function refresh() {
  try {
    const response = await hybridFetch(FEED, {
      redirect: "error",
      cache: "no-store",
      signal: AbortSignal.timeout(8000),
      headers: {
        "User-Agent": "CitrateCommons/0.1 (https://commons.citrate.ai/)",
        Accept: "application/rss+xml, application/xml, text/xml",
        ...validators,
      },
    });
    let items = result.items;
    if (response.status === 304) {
      if (!result.checked || Object.keys(validators).length === 0) bad();
    } else {
      items = await read(response);
      validators = {};
      for (const [key, request] of [
        ["etag", "If-None-Match"],
        ["last-modified", "If-Modified-Since"],
      ]) {
        const value = response.headers.get(key);
        if (value && /^[\x20-\x7e]{1,512}$/.test(value)) validators[request] = value;
      }
    }
    const checked = new Date(Date.now()).toISOString();
    result = Object.freeze({ state: "live", checked, items });
    failures = 0;
    expires = Date.now() + INTERVAL;
  } catch {
    if (result.checked) result = Object.freeze({ ...result, state: "stale" });
    expires = Date.now() + Math.min(INTERVAL, 30_000 * 2 ** failures);
    failures = Math.min(failures + 1, 5);
  }
  return result;
}

// Each warm instance shares only these public titles. No caller chooses the upstream.
export async function radar() {
  if (Date.now() < expires) return result;
  pending ??= refresh().finally(() => {
    pending = undefined;
  });
  return pending;
}
