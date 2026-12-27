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
    signal: AbortSignal.timeout(55000),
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
  const json = await result.json();
  if (!result.ok) throw Error(json.error || "Request failed. Please reload.");
  return json;
}
const arrowVote = (p) =>
  `<a class="score" href="#${p.id}/vote" aria-label="Vote on ${esc(short(p))}"><span>↑ ${p.up}</span><span>↓ ${p.down}</span></a>`;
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
function article(p) {
  if (p.status === "Submitted") return `<div class="plain">${esc(p.body)}</div>`;
  return p.body
    .split(/\n\n+/)
    .map((line) =>
      line.startsWith("## ") ? `<h2>${esc(line.slice(3))}</h2>` : `<p class="plain">${esc(line)}</p>`,
    )
    .join("");
}
function conversation(p, offset) {
  const byId = new Map(p.comments.map((c) => [c.id, c.author]));
  return `<h2>Discussion</h2><p>Anyone with a Citrate Identity account can join this public conversation.</p>
 ${
   user
     ? `<form id="comment"><div id="reply"></div><textarea required maxlength="4000" aria-label="Your comment" placeholder="Share an example, question or objection…" rows="4"></textarea>
 <div class="row"><small>Public as ${esc(user.login)}</small><button class="button dark">Post publicly</button></div></form>`
     : login()
 }
 ${
   p.comments
     .map(
       (
         c,
       ) => `<section class="message"><b>${esc(c.author)}</b> · ${date(c.created)}${c.parent ? `<small>Reply to ${esc(byId.get(c.parent) || "an earlier comment")}</small>` : ""}<p class="plain">${esc(c.body)}</p>
 ${user ? `<button type="button" data-reply="${c.id}">Reply</button>` : ""}</section>`,
     )
     .join("") || "<p>No comments yet.</p>"
 }
 ${pager(p.id + "/discussion", offset, p.more)}`;
}
function ballot(p, vote) {
  const credential = user?.voter;
  return `<h2>Advisory vote</h2><p>Up ${p.up}　·　Down ${p.down}</p>
 <p>Only members with a live MemberSBTv2 on their verified Core address can vote. Each member has one choice for this revision. Your vote cannot approve a proposal.</p>
 ${
   !user
     ? login()
     : !credential
       ? `<p>Your account has no verified active voting credential available.</p>${external("https://membership.citrate.ai/", "Check membership")}`
       : `<div class="citation"><b>Your Core address</b><p>${esc(credential.address)}</p>MemberSBTv2 #${esc(credential.tokenId)} · Chain ${credential.chainId}</div>
 <p>Commons stores this address and token with your vote. Only totals appear publicly. No transaction or fee is required.</p>
 <div class="row">${[
   [1, "↑ Support"],
   [-1, "↓ Oppose"],
   [0, "Clear vote"],
 ]
   .map(
     ([n, desc]) =>
       `<button class="button ${n === vote.choice ? "dark" : "outline"}" data-choice="${n}" ${n === vote.choice ? "disabled" : ""}>${desc}</button>`,
   )
   .join("")}</div>
 <p>Current choice · ${vote.choice === 0 ? "No vote" : vote.choice === 1 ? "Support" : "Oppose"}</p>`
 }`;
}
function detail(p, tab, offset, vote, mountComms) {
  const base = p.id;
  const tabs = { proposal: "Proposal", discussion: "Discussion", vote: "Vote", comms: "Comms" };
  const view = Object.hasOwn(tabs, tab) ? tab : "proposal";
  main.innerHTML = `<a class="back" href="#proposals">← All proposals</a>${tags(p)}<h1>${esc(p.title)}</h1><p class="lead">${esc(p.summary)}</p>
 <div class="tabs">${Object.entries(tabs)
   .map(([k, x]) => `<a href="#${base}/${k}" class="${view === k ? "on" : ""}">${x}</a>`)
   .join("")}</div>
 <div class="grid reading"><div id="piece" class="${view === "comms" ? "" : "card panel article"}">${view === "proposal" ? article(p) : view === "discussion" ? conversation(p, offset) : view === "vote" ? ballot(p, vote) : ""}</div>
 <aside><div class="card panel"><h3>Submission</h3><p>By ${esc(p.author)}<br>${esc(p.origin)} · ${date(p.created)}</p>
 <strong>Revision</strong><p class="digest">${esc(p.revision)}</p>${more(base + "/vote", "Vote on this revision")}<p>${p.up} support · ${p.down} oppose</p>
 ${(p.references || []).map((r) => `<p>${external(r.url, r.label)}</p>`).join("")}
 ${external("/api/commons?op=detail&id=" + base, "View JSON")}</div>
 ${view === "discussion" ? '<div class="card feed participation" id="github">Reading GitHub Discussions…</div>' : ""}</aside></div>`;
  if (view === "discussion") loadDiscussions(p.id);
  if (view === "comms") mountComms($("piece"), { user, proposal: p });
  if ($("comment")) {
    const form = $("comment");
    let parent = null;
    for (const b of main.querySelectorAll("[data-reply]"))
      b.onclick = () => {
        parent = b.dataset.reply;
        $("reply").innerHTML =
          `Reply to ${esc(p.comments.find((c) => c.id === parent).author)} <button type="button">Cancel</button>`;
        $("reply").querySelector("button").onclick = () => {
          parent = null;
          $("reply").textContent = "";
        };
        form.querySelector("textarea").focus();
      };
    form.onsubmit = async (e) => {
      e.preventDefault();
      const btn = form.querySelector("button.dark");
      if (btn.disabled) return;
      const text = form.querySelector("textarea").value;
      if (!text.trim()) return;
      btn.disabled = true;
      try {
        await write("comment", { id: p.id, revision: p.revision, text, parent, consent: true });
        notify("Comment posted.");
        await show();
      } catch (err) {
        notify(err.message);
        btn.disabled = false;
      }
    };
  }
  for (const b of main.querySelectorAll("[data-choice]"))
    b.onclick = () => {
      const choice = Number(b.dataset.choice);
      modal.innerHTML = `<h2>Confirm your vote</h2><p>${esc(p.title)} · ${esc(p.revision.slice(0, 12))}</p><p>You’re choosing “${esc(b.textContent)}” with Core address ${esc(user.voter.address)} and SBT #${esc(user.voter.tokenId)}.</p><div class="row"><button class="button outline" id="cancel">Cancel</button><button class="button dark" id="confirm">Confirm choice</button></div>`;
      modal.showModal();
      $("cancel").onclick = () => modal.close();
      $("confirm").onclick = async (e) => {
        e.target.disabled = true;
        try {
          await write("vote", {
            id: p.id,
            revision: p.revision,
            choice,
            version: vote.version,
            binding: user.binding,
            confirm: true,
          });
          await show();
          notify("Your ballot was updated.");
        } catch (err) {
          notify(err.message);
        } finally {
          modal.close();
        }
      };
    };
}
// Reuse the same operation ID across an ambiguous network retry of identical input.
let pending;
async function write(op, payload) {
  const signature = JSON.stringify([op, payload, csrf]);
  if (pending?.signature !== signature) pending = { signature, key: crypto.randomUUID() };
  const response = await api(op, {}, payload, pending.key);
  pending = null;
  return response;
}
const guide = `<section class="narrow"><h1>Contributor guide</h1><article class="card panel article">
<h2>Bring a question</h2><p>Anyone can read, download and prepare a draft. Start with a concrete problem, an affected interface and an example that would change your mind.</p>
${action("#new", "Open proposal studio")}
<h2>Join the discussion</h2><p>Sign in through Citrate Identity to post or reply. Your public alias appears next to your words. Never post credentials, private conversations or confidential research. For a sensitive issue, contact security@citrate.ai privately.</p>
<h2>Submit a proposal</h2><p>Submission requires an active paid Citrate membership. The studio records authorship, design choices, model checks and evidence. You can download a local draft at any time. A public submission starts as an unnumbered idea. A human editor handles registration.</p>
<h2>Cast a ballot</h2><p>Use the Citrate Identity account linked to your Core node. Voting requires active membership and a live minted MemberSBTv2. Review the address and token before confirming. Your choice is advisory and can be changed or cleared on that revision.</p>
<h2>Build on Commons</h2><p>The app is open source under Apache-2.0. Discuss implementation changes in GitHub Discussions. For a particular proposal, use its Discussion tab.</p>
${external("https://github.com/CitrateNetwork/citrate-commons", "Open the repository")}</article></section>`;
async function show() {
  const n = ++serial;
  const [key, tab, page] = location.hash.slice(1).split("/");
  const isProposal = /^(CIT-\d{4}|IDEA-[a-f0-9-]{36})$/.test(key);
  main.className = "wrap";
  document
    .querySelectorAll("nav a")
    .forEach((a) => a.classList.toggle("on", a.hash.slice(1) === (isProposal ? "proposals" : key)));
  modal.close();
  window.scrollTo(0, 0);
  document.title = "Citrate Commons";
  const wait = (text = "Loading…") => {
    main.innerHTML = empty(text);
  };
  const offset = Number(tab) || 0;
  try {
    if (isProposal) {
      wait();
      const start = Number(page) || 0;
      const [p, mine, comms] = await Promise.all([
        api("detail", { id: key, offset: start }),
        tab === "vote"
          ? sessionReady.then(() => (n === serial && user?.voter ? api("personal", { id: key }) : null))
          : null,
        tab === "comms" ? import("./comms.js") : null,
        ["discussion", "comms"].includes(tab) ? sessionReady : null,
      ]);
      if (n !== serial) return;
      document.title = p.title + " · Citrate Commons";
      detail(p, tab, start, mine, comms?.mountComms);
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
    } else if (key === "account") {
      wait();
      await sessionReady;
      if (n !== serial) return;
      main.innerHTML = `<section class="narrow"><h1>Your account</h1><div class="card panel">${
        user
          ? `<h2>${esc(user.login)}</h2><p>Signed in through Citrate Identity. You can discuss and reply to any public proposal.</p>
   <p>Submission · ${user.member ? "Membership confirmed" : "Active membership not verified"}</p>
   <p>Voting · ${user.voter ? "MemberSBTv2 #" + esc(user.voter.tokenId) + " on " + esc(user.voter.address) : "Live Core credential not verified"}</p>
   <div class="row">${external("https://membership.citrate.ai/", "Membership")}<button class="button outline" id="out">Sign out</button></div>`
          : login()
      }</div></section>`;
      if ($("out"))
        $("out").onclick = async () => {
          try {
            const r = await api("logout", {}, {});
            location.replace(r.revoked ? "/" : "/#logout-warning");
          } catch (e) {
            notify(e.message);
          }
        };
    } else if (key === "guide") main.innerHTML = guide;
    else if (key === "radar") {
      main.innerHTML = `<section class="narrow"><h1>Ecosystem radar</h1><p>Latest topics from Ethereum Magicians. Open a story to join the original conversation.</p><input type="search" aria-label="Search feed" id="find" placeholder="Search topics and categories"><div id="feed">Updating…</div></section>`;
      loadFeed(true);
    } else if (["proposals", "comms", "discussions"].includes(key)) {
      wait();
      const pageItems = await api("list", { offset });
      if (n !== serial) return;
      items = pageItems;
      const headings = { proposals: "Proposals", discussions: "Discussions", comms: "Citrate Comms" };
      main.innerHTML = `<section class="narrow"><div class="heading"><h1>${headings[key]}</h1>${action("#new", "＋ New proposal")}</div>
   ${key === "comms" ? "<p>Choose a proposal to share in an authorized group. Comms messages stay in Comms.</p>" : key === "discussions" ? '<p>Ask a question or raise an objection on a proposal. For changes to Commons itself, use <a class="more" href="https://github.com/CitrateNetwork/citrate-commons/discussions">GitHub Discussions ↗</a>.</p>' : ""}
   <input type="search" aria-label="Filter proposals" id="find" placeholder="Filter this page by title, track or number"><div class="stack" id="rows">${rows(key)}</div>${pager(key, offset, items.length === 50)}
   ${key === "discussions" ? '<div class="card feed participation" id="github">Reading GitHub Discussions…</div>' : ""}</section>`;
      if (key === "discussions") loadDiscussions();
      $("find").oninput = (e) => ($("rows").innerHTML = rows(key, e.target.value));
    } else {
      main.innerHTML =
        hero +
        `<div class="grid"><section>${title("Proposals", "proposals")}<div class="stack" id="cards">Loading proposals…</div>
   <div class="card panel participation"><h3>Take part in Commons</h3><p>Sign in to join a discussion. Members can submit proposals. Voting requires a live membership token linked to Core.</p>${more("guide", "How participation works")}</div></section>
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
        '<p><a class="more" href="#proposals">All proposals →</a></p>',
      );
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
    $("account").textContent = "My account";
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
    history.replaceState(null, "", "/" + (/^#[a-z0-9/-]*$/i.test(target) ? target : ""));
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
