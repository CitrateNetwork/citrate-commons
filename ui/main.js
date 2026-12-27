// SPDX-License-Identifier: Apache-2.0
const $ = (id) => document.getElementById(id),
  main = $("main"),
  modal = $("modal");
const esc = (x) =>
  String(x ?? "").replace(
    /[&<>"']/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c],
  );
const alias = location.hostname.endsWith(".vercel.app");
const home = "https://commons.citrate.ai";
const date = (x) =>
  new Date(x).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
const external = (url, text) =>
  `<a class="more" rel="noreferrer noopener" href="${esc(url)}" target="_blank">${esc(text)} ↗</a>`;
const short = (p) => (p.id.startsWith("IDEA-") ? "Idea " + p.id.slice(5, 13) : p.id);
const more = (url, text) => `<a class="more" href="#${url}">${text} →</a>`;
const action = (href, text, style = "dark") => `<a class="button ${style}" href="${href}">${text}</a>`;
const tags = (p) =>
  `<div class="tags"><span class="code ${p.track === "Interface" ? "purple" : ""}">${p.track === "Interface" ? "&lt;/&gt;" : "◇"} ${esc(short(p))}</span><span>${esc(p.track)}</span><span class="badge">${esc(p.status)}</span></div>`;
const login = () => action("/auth/login", "Sign in with Citrate");
const empty = (text) => `<div class="card panel">${esc(text)}</div>`;
let user = null,
  csrf,
  serial = 0,
  sessionReady,
  items = [],
  timer,
  authIssue = false;
function notify(text) {
  clearTimeout(timer);
  $("notice").textContent = text;
  timer = setTimeout(() => ($("notice").textContent = ""), 5800);
}
async function api(op, query = {}, data, request = crypto.randomUUID()) {
  const url = "/api/commons?" + new URLSearchParams({ op, ...query });
  const result = await fetch(url, {
    cache: "no-store",
    redirect: "error",
    credentials: "same-origin",
    signal: AbortSignal.timeout(55000),
    ...(["personal", "dashboard"].includes(op) ? { headers: { "X-Commons-CSRF": csrf } } : {}),
    ...(data
      ? {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "X-Commons-CSRF": csrf,
            "Idempotency-Key": request,
          },
          body: JSON.stringify(data),
        }
      : {}),
  });
  const json = await result.json().catch(() => null);
  if (!result.ok || !json) {
    throw Object.assign(Error(json?.error || "Could not load Commons. Please try again."), {
      status: result.ok ? 0 : result.status,
    });
  }
  return json;
}
const arrowVote = (p) =>
  `<a class="score" href="#${p.id}/vote" aria-label="Vote on ${esc(short(p))}, ${p.up} support, ${p.down} oppose">Vote <span>↑ ${p.up}</span><span>↓ ${p.down}</span></a>`;
function card(p) {
  return `<article class="card proposal">${tags(p)}<h3><a href="#${p.id}">${esc(p.title)}</a></h3><p>${esc(p.summary)}</p>
 <div class="meta"><a href="#${p.id}/discussion"><svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M21 11a9 9 0 0 1-13 8l-5 1 1-5A9 9 0 1 1 21 11Z"/></svg> Discussion · ${p.comments}</a>
 <a href="#${p.id}/comms">Comms</a>${arrowVote(p)}</div></article>`;
}
function title(text, link = "", action = "View all") {
  return `<div class="heading"><h2>${text}</h2>${link ? more(link, action) : ""}</div>`;
}
function pager(target, start, hasMore) {
  return `<div class="row pagination">${start > 0 ? more(target + "/" + Math.max(0, start - 50), "Previous page") : ""}${hasMore ? more(target + "/" + (start + 50), "Next page") : ""}</div>`;
}
const hero = `<section class="hero"><div class="kicker">●　CITRATE NETWORK</div>
<h1>Citrate Commons</h1><p>Explore, discuss, and shape the standards behind Citrate.</p>
<div class="row">${action("#new", "＋ New proposal", "lime")}<a href="#guide">Contributor guide ↗</a></div></section>`;
function rows(purpose, query = "") {
  const list = items.filter((p) =>
    (p.title + p.id + p.summary + p.track).toLowerCase().includes(query.trim().toLowerCase()),
  );
  return (
    list
      .map((p) =>
        purpose === "proposals"
          ? card(p)
          : `<a href="#${p.id}/${purpose === "comms" ? "comms" : "discussion"}" class="card panel thread">${tags(p)}<h3>${esc(p.title)}</h3>${purpose === "comms" ? "Share in a group" : p.comments + " comments"} →</a>`,
      )
      .join("") || empty("No matching proposals.")
  );
}
function feed(data, limit) {
  return `<div class="card feed"><div class="row"><span class="rss"><svg viewBox="0 0 24 24" width="21" height="21" stroke="currentColor" fill="none" stroke-linecap="round" stroke-width="2"><path d="M4 4a16 16 0 0 1 16 16M4 10a10 10 0 0 1 10 10"/><circle cx="5" cy="19" r="1"/></svg></span><div><strong>Ethereum Magicians</strong>
 <div class="small">RSS feed · ${data.state === "live" ? "Synced" : data.state === "stale" ? "Last synced" : "Unavailable"} ${data.checked ? esc(new Date(data.checked).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })) : ""}</div></div>${external("https://ethereum-magicians.org/latest.rss", "RSS")}</div>
 ${
   data.items
     .slice(0, limit)
     .map(
       (r) =>
         `<a class="topic" href="${esc(r.url)}" rel="noopener noreferrer" target="_blank"><div class="small"><b>${esc(r.category)}</b>　·　${date(r.date)}</div>${esc(r.title)}<i>↗</i></a>`,
     )
     .join("") || "<p>There are no topics to show.</p>"
 }
 ${limit === 4 ? more("radar", "All topics") : ""}</div>`;
}
const github = "https://github.com/CitrateNetwork/citrate-commons/discussions";
async function loadDiscussions(proposal = "") {
  const slot = $("github");
  let data;
  try {
    data = await api("discussions");
  } catch {
    data = { state: "unavailable", items: [] };
  }
  if (!slot.isConnected) return;
  const topics = data.items.filter(
    (t) =>
      !proposal ||
      t.title
        .toUpperCase()
        .split(/[^A-Z0-9-]+/)
        .includes(proposal.toUpperCase()),
  );
  const fallback =
    data.state !== "live"
      ? "The GitHub feed is unavailable. Open the repository to read the latest threads."
      : proposal
        ? "No recent public thread names this proposal."
        : "There are no public GitHub threads yet.";
  slot.innerHTML = `<div class="row"><strong>GitHub Discussions</strong>${external(github, "Open forum")}</div>
    ${topics.map((t) => `<a class="topic" href="${esc(t.url)}" rel="noopener noreferrer" target="_blank"><div class="small">Updated ${date(t.updated)}</div>${esc(t.title)}<i>↗</i></a>`).join("") || `<p>${fallback}</p>`}
    <p class="small">Include ${proposal ? esc(proposal) : "a proposal ID"} in a GitHub thread title to link it here. GitHub reactions are separate from Commons votes.</p>`;
}
async function loadFeed(showAll) {
  const slot = $("feed");
  let data;
  try {
    data = await api("radar");
  } catch {
    data = { state: "unavailable", items: [] };
  }
  if (!slot.isConnected) return;
  slot.innerHTML = feed(data, showAll ? 90 : 4);
  if (showAll)
    $("find").oninput = (e) => {
      slot.innerHTML = feed(
        {
          ...data,
          items: data.items.filter((x) =>
            (x.category + " " + x.title).toLowerCase().includes(e.target.value.toLowerCase()),
          ),
        },
        90,
      );
    };
}
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
function byline({ profile, author }) {
  const linked = uuid.test(profile?.id) && profile.name;
  const name = linked ? profile.name : author;
  const icon = `<span class="actor-icon" aria-hidden="true">${esc(Array.from(name || "?")[0].toUpperCase())}</span>`;
  const label = icon + "<bdi>" + esc(name) + "</bdi>";
  return linked
    ? `<a class="byline" href="#profile/${profile.id}">${label}</a>`
    : `<span class="byline">${label}</span>`;
}
// These styles and modules belong to secondary routes, outside the homepage budget.
function styles(name) {
  const id = name + "-css";
  if ($(id)) return;
  const link = document.createElement("link");
  Object.assign(link, { id, rel: "stylesheet", href: "/" + name + ".css" });
  document.head.append(link);
}
async function logout() {
  try {
    const r = await api("logout", {}, {});
    location.replace(r.revoked ? "/" : "/#logout-warning");
  } catch (error) {
    notify(error.message);
  }
}
// A network retry reuses its key, even if another operation finished in between.
// Hold only digests in memory. Successful writes and definitive rejections release them.
const pending = new Map();
async function write(op, payload) {
  const bytes = new TextEncoder().encode(JSON.stringify([op, payload, csrf]));
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)).join(".");
  if (!pending.has(digest)) {
    if (pending.size >= 32) pending.delete(pending.keys().next().value);
    pending.set(digest, crypto.randomUUID());
  }
  try {
    const result = await api(op, {}, payload, pending.get(digest));
    pending.delete(digest);
    return result;
  } catch (error) {
    if (error.status >= 400 && error.status < 500 && error.status !== 408) pending.delete(digest);
    throw error;
  }
}
const guide = `<section class="narrow"><h1>Contributor guide</h1><article class="card panel article">
<h2>Bring a question</h2><p>Anyone can read, download and prepare a draft. Start with a concrete problem, an affected interface and an example that would change your mind.</p>
${action("#new", "Open proposal studio")}
<h2>Join the discussion</h2><p>Sign in through Citrate Identity to post or reply in the <a class="more" href="#discussions">forum</a> or on a proposal. No membership is needed. Use <a class="more" href="#account">My Commons</a> to find replies, set a public name and bio, or save a copy of your public profile. A public profile links your past and future contributions. Otherwise, your Citrate alias appears. Never post credentials, private conversations or confidential research. For a sensitive issue, contact security@citrate.ai privately.</p>
<h2>Submit a proposal</h2><p>Submission requires an active paid Citrate membership. The studio records authorship, design choices, model checks and evidence. You can download a local draft at any time. A public submission starts as an unnumbered idea. A human editor handles registration.</p>
<h2>Cast a ballot</h2><p>Use the Citrate Identity account linked to your Core node. Voting requires active membership and a live minted MemberSBTv2. Review the address and token before confirming. Your choice is advisory and can be changed or cleared on that revision.</p>
<h2>Build on Commons</h2><p>The app is open source under Apache-2.0. Discuss implementation changes in GitHub Discussions. For a particular proposal, use its Discussion tab.</p>
${external("https://github.com/CitrateNetwork/citrate-commons", "Open the repository")}</article></section>`;
async function show() {
  const n = ++serial;
  const [key, tab, page, focus] = location.hash.slice(1).split("/");
  const isProposal = /^(CIT-\d{4}|IDEA-[a-f0-9-]{36})$/.test(key);
  main.className = "wrap";
  document
    .querySelectorAll("nav a")
    .forEach((a) => a.classList.toggle("on", a.hash.slice(1) === (isProposal ? "proposals" : ["forum","topic"].includes(key) ? "discussions" : key)));
  modal.close();
  window.scrollTo(0, 0);
  document.title = "Citrate Commons";
  const wait = (text = "Loading…") => {
    main.innerHTML = empty(text);
  };
  const offset = Number(tab) || 0;
  const ctx = () => ({
    user, authIssue, esc, date, action, external, login, more, pager, tags, short, byline, modal, api,
    write, notify, logout, loadDiscussions, refresh: show, isCurrent: () => n === serial,
  });
  try {
    if (isProposal || key === "topic") {
      wait();
      styles("community");
      const id = isProposal ? key : tab;
      const anchor = uuid.test(focus) ? focus : "";
      const [data, module, comms] = await Promise.all([
        api(isProposal ? "detail" : "topic", { id, offset: Number(page) || 0, ...(anchor ? { focus: anchor } : {}) }),
        import("./community.js"),
        isProposal && tab === "comms" ? import("./comms.js") : null,
      ]);
      if (n !== serial) return;
      document.title = data.title + " · Citrate Commons";
      const view = ["discussion", "vote", "comms"].includes(tab) ? tab : "proposal";
      module.mountCommunity(main, data, isProposal ? view : "topic", anchor,
        ctx(), sessionReady.then(ctx), comms?.mountComms);
    } else if (key === "discussions" || key === "forum") {
      wait();
      styles("community");
      styles("forum");
      const [{ mountForum }] = await Promise.all([import("./forum.js"), tab === "new" && sessionReady]);
      if (n === serial) await mountForum(main, ctx(), { key, tab, page });
    } else if (key === "new") {
      wait();
      const [{ mountStudio }] = await Promise.all([import("./studio.js"), sessionReady]);
      if (n !== serial) return;
      main.replaceChildren();
      mountStudio(main, {
        user,
        onCancel: () => (location.hash = "proposals"),
        submit: async (data) => {
          const result = await write("submit", data);
          location.hash = result.id;
          notify("Your proposal is open for discussion.");
        },
      });
    } else if (key === "account" || key === "profile") {
      wait();
      const own = key === "account";
      if (own) await sessionReady;
      if (n !== serial) return;
      if (own && !user) {
        main.innerHTML = `<section class="narrow"><h1>Your Commons</h1><div class="card panel"><p>Sign in to see your conversations and manage your public profile.</p>${login()}</div></section>`;
        return;
      }
      if (!own && !uuid.test(tab)) throw Error("Profile not found.");
      if (own) wait("Opening your homepage · " + user.login);
      styles("community");
      styles("profile");
      const { mountProfile } = await import("./profile.js");
      if (n === serial) await mountProfile(main, ctx(), own ? "" : tab);
    } else if (key === "guide") main.innerHTML = guide;
    else if (key === "radar") {
      main.innerHTML = `<section class="narrow"><h1>Ecosystem radar</h1><p>Latest topics from Ethereum Magicians. Open a story to join the original conversation.</p><input type="search" aria-label="Search feed" id="find" placeholder="Search topics and categories"><div id="feed">Updating…</div></section>`;
      loadFeed(true);
    } else if (["proposals", "comms"].includes(key)) {
      wait();
      const pageItems = await api("list", { offset });
      if (n !== serial) return;
      items = pageItems;
      const headings = { proposals: "Proposals", comms: "Citrate Comms" };
      main.innerHTML = `<section class="narrow"><div class="heading"><h1>${headings[key]}</h1>${action("#new", "＋ New proposal")}</div>
   ${key === "comms" ? "<p>Choose a proposal to share in an authorized group. Comms messages stay in Comms.</p>" : ""}
   <input type="search" aria-label="Filter proposals" id="find" placeholder="Filter this page by title, track or number"><div class="stack" id="rows">${rows(key)}</div>${pager(key, offset, items.length === 50)}
   </section>`;
      $("find").oninput = (e) => ($("rows").innerHTML = rows(key, e.target.value));
    } else {
      main.innerHTML =
        hero +
        `<div class="grid"><section>${title("Proposals", "proposals")}<div class="stack" id="cards">Loading proposals…</div>
   <div class="card panel participation"><h3>Community forum</h3><p>Share a research question or get help building on Citrate. Any Citrate account can start a conversation.</p><div class="row">${action("#discussions", "Browse forum")} ${more("forum/new", "Start a topic")}</div></div></section>
   <aside>${title("Ecosystem radar", "radar", "Open radar")}<div id="feed">Updating…</div></aside></div>`;
      loadFeed(false);
      const result = await api("list");
      if (n === serial) $("cards").innerHTML = result.slice(0, 6).map(card).join("");
    }
  } catch (error) {
    if (n === serial) {
      wait(error.message);
      main.insertAdjacentHTML(
        "beforeend",
        '<div class="row participation"><button class="button outline" id="retry">Try again</button><a class="more" href="#discussions">Forum</a><a class="more" href="#proposals">Proposals</a></div>',
      );
      $("retry").onclick = show;
    }
  }
}
async function checkAccount(current) {
  if (!alias) {
    try {
      const session = await api("session");
      user = session.user;
      csrf = session.csrf;
    } catch {
      authIssue = true;
    }
  }
  if (user) {
    $("account").textContent = "My Commons";
    $("account").href = "#account";
  }
  if (authIssue) notify("Account verification is unavailable. Reading remains open.");
  else if (current)
    notify(
      current === "#signed-in" && user
        ? "Signed in as " + user.login
        : current === "#logout-warning"
          ? "Signed out locally. Remote revocation could not be confirmed."
          : "Sign-in could not be completed. Please try again.",
    );
}
function enhance() {
  // Static artwork is enough to render the page. Motion starts after load and a paint.
  if (!window.matchMedia || !window.IntersectionObserver || navigator.connection?.saveData) return;
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
  function schedule() {
    if (reduced.matches || document.hidden) return;
    reduced.removeEventListener("change", schedule);
    document.removeEventListener("visibilitychange", schedule);
    const start = () => import("./motion.js").then(({ animate }) => animate(reduced)).catch(() => {});
    requestAnimationFrame(() => {
      if (window.requestIdleCallback) window.requestIdleCallback(start, { timeout: 1500 });
      else setTimeout(start, 80);
    });
  }
  reduced.addEventListener("change", schedule);
  document.addEventListener("visibilitychange", schedule);
  schedule();
}
function boot() {
  modal.onclose = () => {
    if (!modal.open) {
      modal.replaceChildren();
      modal.removeAttribute("aria-labelledby");
    }
  };
  if (alias) $("account").href = home + "/auth/login";
  const current = ["#signed-in", "#signin-error", "#logout-warning"].includes(location.hash)
    ? location.hash
    : "";
  if (current) {
    let target = "";
    try {
      target = sessionStorage.getItem("return") || "";
      sessionStorage.removeItem("return");
    } catch {}
    history.replaceState(null, "", "/" + (/^#[a-z0-9_/?&%+=.-]{0,1500}$/i.test(target) ? target : ""));
  }
  document.addEventListener("click", (event) => {
    const a = event.target.closest("a");
    if (a?.getAttribute("href") === "/auth/login") {
      if (alias) {
        event.preventDefault();
        location.href = home + "/auth/login";
        return;
      }
      try {
        sessionStorage.setItem("return", location.hash);
      } catch {}
    }
  });
  sessionReady = checkAccount(current);
  addEventListener("hashchange", show);
  show();
  if (document.readyState === "complete") enhance();
  else addEventListener("load", enhance, { once: true });
  setInterval(() => {
    if (!document.hidden && $("feed")) loadFeed(location.hash === "#radar");
  }, 900000);
}
boot();
