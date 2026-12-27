// SPDX-License-Identifier: Apache-2.0
// Optional offline acceptance test. Build first. Use a fresh marked test cluster,
// CHROME_PATH and an existing playwright-core installation (NODE_PATH is supported).
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { mkdir, readFile } from "node:fs/promises";
import { createRequire, registerHooks } from "node:module";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { founding } from "../lib/founding.mjs";
import { database, seed } from "../lib/store.mjs";
import { provision } from "./postgres.mjs";

const { chromium } = createRequire(import.meta.url)("playwright-core");
const base = "http://127.0.0.1:4185";
const sessions = new Map();
const reader = { id: "reader", login: "Citrate-Reader", member: false, voter: null };
const member = {
  id: "reviewer",
  login: "Citrate-Reviewer",
  member: true,
  voter: {
    address: "0x" + "ab".repeat(20),
    tokenId: "19",
    chainId: 40204,
    contract: "0xb35848ea81b1070849641d382b6052b486c7ad3c",
  },
};

// The only replaced API import is the verified identity boundary. Every page
// gets a separate random session, even when returning as the same actor.
export async function authenticate(cookie, { checkMembership = true } = {}) {
  const session = sessions.get(cookie);
  if (!session) throw Object.assign(Error("Anonymous"), { status: 401 });
  if (checkMembership) return session;
  return { ...session, user: { ...session.user, member: false, voter: null } };
}

async function handler() {
  const entry = new URL("../api/commons.js?offline-browser", import.meta.url).href;
  const hook = registerHooks({
    resolve(specifier, context, next) {
      if (context.parentURL !== entry || specifier !== "../lib/auth.mjs") return next(specifier, context);
      const source = `export * from ${JSON.stringify(new URL(specifier, entry).href)};
        export { authenticate } from ${JSON.stringify(import.meta.url)};`;
      return { shortCircuit: true, url: "data:text/javascript," + encodeURIComponent(source) };
    },
  });
  try {
    return (await import(entry)).default;
  } finally {
    hook.deregister();
  }
}

async function layout(page, name) {
  // Let transient notices clear before capturing the settled layout.
  if (process.env.SHOT_DIR)
    await page.locator("#notice:empty").waitFor({ state: "attached", timeout: 10000 });
  for (const width of [360, 1280]) {
    await page.setViewportSize({ width, height: width === 360 ? 800 : 900 });
    const [size, height] = await page.evaluate(() => [
      document.documentElement.scrollWidth,
      document.documentElement.scrollHeight,
    ]);
    assert.equal(size, width, `${name} overflows at ${width}px`);
    if (process.env.SHOT_DIR) {
      // Leave room for window chrome so a single capture covers the entire
      // application without the repeated tiles of a stitched page.
      await page.bringToFront();
      await page.setViewportSize({ width, height: height + 128 });
      await page.evaluate(() => window.scrollTo(0, 0));
      await page.screenshot({
        path: join(process.env.SHOT_DIR, `commons-${name}-${width}.png`),
        clip: { x: 0, y: 0, width, height },
      });
    }
  }
}

test("S5 participation in isolated Chromium with real API and restricted PostgreSQL", async (t) => {
  assert.ok(process.env.CHROME_PATH, "CHROME_PATH must point to a local Chromium executable");
  const api = await handler();
  const { headers } = JSON.parse(await readFile(new URL("../vercel.json", import.meta.url), "utf8"));
  const security = Object.fromEntries(headers[0].headers.map(({ key, value }) => [key, value]));
  const errors = [];
  const attempts = [];
  const network = t.mock.method(globalThis, "fetch", async () => {
    throw Error("External fetch disabled");
  });
  const { sql, url } = await provision(process.env.TEST_DATABASE_URL);
  process.env.DATABASE_URL = url.href;
  let browser;
  try {
    await seed(sql, founding);
    if (process.env.SHOT_DIR) await mkdir(process.env.SHOT_DIR, { recursive: true });
    browser = await chromium.launch({
      executablePath: process.env.CHROME_PATH,
      headless: true,
      env: { PATH: process.env.PATH, HOME: process.env.HOME, TMPDIR: process.env.TMPDIR },
      args: ["--disable-background-networking"],
    });
    t.diagnostic("Chromium " + browser.version());
    async function open(path, user) {
      const cookie = randomUUID();
      if (user) sessions.set(cookie, { user, csrf: randomBytes(32).toString("base64url") });
      const page = await browser.newPage({ offline: true, serviceWorkers: "block", reducedMotion: "reduce" });
      page.setDefaultTimeout(7500);
      page.on("pageerror", (error) => errors.push(error.message));
      await page.route("**/*", async (route) => {
        const request = route.request();
        const url = new URL(request.url());
        if (url.origin !== base) {
          errors.push("Non-local request blocked");
          return route.abort();
        }
        const path = url.pathname === "/" ? "/index.html" : url.pathname;
        if (/^\/[a-z]+\.(html|js|css|svg)$/.test(path) && request.method() === "GET") {
          const file = new URL("../public" + path, import.meta.url);
          return route.fulfill({ path: fileURLToPath(file), headers: security });
        }
        const op = url.searchParams.get("op");
        if (
          path !== "/api/commons" ||
          ![
            "session",
            "list",
            "dashboard",
            "personal",
            "detail",
            "forum",
            "topic",
            "profile",
            "reply",
            "comment",
            "vote",
            "radar",
            "discussions",
          ].includes(op)
        ) {
          errors.push("Unexpected test route");
          return route.abort();
        }
        if (op === "discussions" || op === "radar")
          return route.fulfill({ json: { items: [], state: "unavailable" } });
        const headers = {
          ...request.headers(),
          host: "commons.citrate.ai",
          origin: "https://commons.citrate.ai",
          cookie,
        };
        const result = { headers: {} };
        await api(
          {
            url: path + url.search,
            method: request.method(),
            headers,
            body: request.postData() ?? undefined,
          },
          {
            setHeader(key, value) {
              result.headers[key] = value;
            },
            set statusCode(value) {
              result.status = value;
            },
            end(body) {
              result.body = body;
            },
          },
        );
        if (op === "comment" && result.status === 200) {
          attempts.push(headers["idempotency-key"]);
          // The transaction is already committed. Lose only the first response body.
          if (attempts.length === 1) result.body = "{";
        }
        if (result.status >= 400 && !(op === "profile" && result.status === 404))
          errors.push(`${op} returned ${result.status}`);
        return route.fulfill(result);
      });
      await page.goto(base + "/#" + path);
      return page;
    }

    const anonymous = await open("CIT-0001/discussion");
    await anonymous.locator('#composer a[href="/auth/login"]').waitFor();
    assert.equal(await anonymous.locator("#comment, [data-choice]").count(), 0);
    await layout(anonymous, "anonymous");

    const author = await open("account", reader);
    await author.click("#profile-edit");
    await author.fill("[name=display]", "River");
    await author.fill("[name=bio]", "Following draft reviews.");
    await author.check("[name=published]");
    await author.click("#profile-form [type=submit]");
    const profile = await author.locator('.profile-actions a[href^="#profile/"]').getAttribute("href");
    await author.click("#profile-edit");
    await author.fill("[name=display]", "River North");
    await author.click("#profile-form [type=submit]");
    await author.getByRole("heading", { name: "River North" }).waitFor();
    await author.click('nav a[href="#discussions"]');
    await author.getByRole("link", { name: "New topic", exact: true }).click();
    const title = "How long should draft reviews stay open?";
    await author.fill("#new-topic [name=title]", title);
    await author.selectOption("#new-topic [name=category]", "Governance");
    await author.fill("#new-topic [name=text]", "Would two weeks give everyone time to respond?");
    await author.check("#new-topic [name=consent]");
    await layout(author, "new-topic");
    await author.click("#publish-topic");
    await author.getByRole("heading", { name: title }).waitFor();
    const topic = new URL(author.url()).hash;
    assert.match(topic, /^#topic\/[a-f0-9-]{36}$/);
    assert.equal(await author.locator(".post a.byline").getAttribute("href"), profile);
    await author.click('.back[href="#discussions"]');
    await author.fill("#forum-search [name=q]", "draft reviews");
    await author.selectOption("#forum-search [name=category]", "Governance");
    await author.click("#forum-search button");
    await author.getByRole("heading", { name: "Search results" }).waitFor();
    await author.getByRole("link", { name: title }).waitFor();
    assert.match(author.url(), /q=draft\+reviews&category=Governance/);
    await layout(author, "forum");
    await author.getByRole("link", { name: title }).click();
    await author.fill("#comment textarea", "A calendar example would help.");
    await author.click("#comment [type=submit]");
    await author.locator(".message.highlighted").waitFor();

    const reviewer = await open(topic.slice(1), member);
    await reviewer.click(".message [data-reply]");
    await reviewer.fill("#comment textarea", "We could try two working weeks.");
    await reviewer.click("#comment [type=submit]");
    await reviewer.locator(".message.highlighted .context").waitFor();
    assert.match(await reviewer.locator(".highlighted .context").innerText(), /River North/);
    await layout(reviewer, "thread");

    await author.goto(base + "/#CIT-0001/discussion");
    await author.getByText("Your saved choice · No vote").waitFor();
    assert.equal(await author.locator("[data-choice]").count(), 0);
    const comment = "Could we publish an example review schedule?";
    await author.fill("#comment textarea", comment);
    await author.click("#comment [type=submit]");
    await author.locator(".post-error").filter({ hasText: /retry/i }).waitFor();
    assert.equal(await author.inputValue("#comment textarea"), comment);
    await author.click("#comment [type=submit]");
    await author.locator(".highlighted").filter({ hasText: comment }).waitFor();
    assert.equal(attempts.length, 2);
    assert.ok(attempts[0] && attempts[0] === attempts[1]);
    const comments = await sql`SELECT id FROM comments WHERE actor=${reader.id} AND body=${comment}`;
    assert.equal(comments.length, 1);
    assert.equal(new URL(author.url()).hash, "#CIT-0001/discussion/0/" + comments[0].id);
    await layout(author, "discussion");

    await reviewer.goto(base + "/#CIT-0001/vote");
    await reviewer.click('[data-choice="1"]');
    await reviewer.click("#cancel");
    assert.equal((await sql`SELECT choice FROM ballots`).length, 0);
    for (const [n, label] of [
      [1, "Support"],
      [-1, "Oppose"],
      [0, "No vote"],
    ]) {
      await reviewer.click(`[data-choice="${n}"]`);
      assert.ok((await reviewer.locator("#modal").innerText()).includes(member.voter.address));
      await reviewer.click("#confirm");
      await reviewer.getByText("Your choice · " + label, { exact: true }).waitFor();
      const [row] = await sql`SELECT choice FROM ballots WHERE actor=${member.id}`;
      assert.equal(row.choice, n);
      if (n === 1) {
        await layout(reviewer, "vote");
        await anonymous.goto(base + "/#CIT-0001/vote");
        await anonymous.getByText("↑ 1 support").waitFor();
        assert.equal(await anonymous.locator("[data-choice], .your-vote").count(), 0);
        assert.ok(!(await anonymous.locator("main").innerText()).includes(member.voter.address));
      }
    }
    await author.close();
    const returning = await open("account", reader);
    await returning.getByRole("heading", { name: "River North" }).waitFor();
    await returning
      .locator(".profile-items")
      .getByText(/Citrate-Reviewer replied/)
      .waitFor();
    assert.equal(
      await returning.locator('.profile-actions a[href^="#profile/"]').getAttribute("href"),
      profile,
    );
    await layout(returning, "home");
    await anonymous.goto(base + "/" + profile);
    await anonymous.getByRole("heading", { name: "River North" }).waitFor();
    assert.equal(await anonymous.locator("#profile-edit, .profile-access").count(), 0);
    await layout(anonymous, "profile");
    const [download] = await Promise.all([
      anonymous.waitForEvent("download"),
      anonymous.click("#profile-download"),
    ]);
    const data = await download.createReadStream();
    let document = "";
    for await (const part of data) document += part;
    assert.deepEqual(JSON.parse(document), {
      "@context": "https://schema.org",
      "@type": "Person",
      name: "River North",
      description: "Following draft reviews.",
      url: "https://commons.citrate.ai/" + profile,
    });
    await returning.click("#profile-edit");
    await returning.uncheck("[name=published]");
    await returning.click("#profile-form [type=submit]");
    await returning.getByText("YOUR PRIVATE HOME").waitFor();
    await anonymous.reload();
    await anonymous.getByRole("heading", { name: "Profile unavailable" }).waitFor();
    await anonymous.goto(base + "/" + topic);
    await anonymous.locator(".post .byline").filter({ hasText: reader.login }).waitFor();
    assert.equal(await anonymous.locator(".post a.byline").count(), 0);
    assert.equal(network.mock.callCount(), 0);
    assert.deepEqual(errors, []);
  } finally {
    await browser?.close();
    await Promise.all([database().end({ timeout: 3 }), sql.end({ timeout: 3 })]);
    sessions.clear();
  }
});
