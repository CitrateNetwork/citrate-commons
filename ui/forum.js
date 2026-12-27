// SPDX-License-Identifier: Apache-2.0
const categories = ["General", "Research", "Development", "Governance", "Support"];
const pageSize = 50;
const lastOffset = 100000;
const options = (selected) =>
  categories.map((name) => `<option${name === selected ? " selected" : ""}>${name}</option>`).join("");

// Keep submitted filters in the hash so Back and shared links restore the same view.
export function forumQuery(tab = "") {
  const [start, search] = tab.split("?", 2);
  const params = new URLSearchParams(search);
  const offset = Number(start);
  const category = params.get("category");
  return {
    offset: offset > 0 && offset <= lastOffset && offset % pageSize === 0 ? offset : 0,
    q: (params.get("q") || "")
      .replace(/[\p{Cc}\u2028\u2029]/gu, " ")
      .trim()
      .slice(0, 120)
      .toWellFormed(),
    category: categories.includes(category) ? category : "",
  };
}

export function forumLink({ q, category, offset = 0 }) {
  const params = new URLSearchParams();
  if (q) params.set("q", q);
  if (category) params.set("category", category);
  return "#discussions" + (offset || params.size ? "/" + offset : "") + (params.size ? "?" + params : "");
}

function noTopics(offset, filtered) {
  if (offset) return "<p>No more topics on this page.</p>";
  if (filtered) return "<p>No topics match these filters. Try a different category or search term.</p>";
  return `<div class="forum-invite">
    <svg aria-hidden="true" width="56" height="52" viewBox="0 0 56 52" fill="none" stroke="currentColor" stroke-linejoin="round" stroke-width="2">
      <path d="M22 17h22a9 9 0 0 1 9 9v21l-9-5H22a9 9 0 0 1-9-9v-7a9 9 0 0 1 9-9Z" fill="#bdfa89"/>
      <path d="M12 4h21a9 9 0 0 1 9 9v9a9 9 0 0 1-9 9H13L3 37V13a9 9 0 0 1 9-9Z" fill="white"/>
      <path d="M14 18h.1m8-.1h.1m8-.1h.1" stroke-linecap="round" stroke-width="4"/>
    </svg>
    <div><h3>No topics yet</h3>
      <p>What are you working on? Invite others to weigh in.</p>
      <a class="more" href="#forum/new">Start the first topic →</a>
    </div>
  </div>`;
}

function topics({ items, more }, query, { esc, date, byline }) {
  const { q, category, offset } = query;
  const link = (n) => esc(forumLink({ q, category, offset: n }));
  const rows = items
    .map(
      (topic) => `
    <article class="forum-entry">
      <div class="forum-meta">
        <span class="forum-category">${esc(topic.category)}</span>
        ${byline(topic)}
      </div>
      <h3><a href="#topic/${esc(topic.id)}">${esc(topic.title)}</a></h3>
      <div class="forum-meta small">
        <span>${esc(topic.replies)} ${topic.replies === 1 ? "reply" : "replies"}</span>
        <span>Last active <time datetime="${esc(topic.updated)}">${esc(date(topic.updated))}</time></span>
      </div>
    </article>`,
    )
    .join("");
  const filtered = q || category;
  const next = more && offset < lastOffset;
  return `<div class="card forum-list">
    <div class="heading"><h2>${filtered ? "Search results" : "Latest activity"}</h2>
      ${filtered ? '<a class="more" href="#discussions">Clear filters</a>' : ""}
    </div>
    ${rows || `<div class="forum-empty" role="status">${noTopics(offset, filtered)}</div>`}
  </div>
  ${
    offset || next
      ? `<div class="row pagination" role="navigation" aria-label="Forum pages">
    ${offset ? `<a class="more" href="${link(offset - pageSize)}">← Previous page</a>` : ""}
    <span class="small">Page ${offset / pageSize + 1}</span>
    ${next ? `<a class="more" href="${link(offset + pageSize)}">Next page →</a>` : ""}
  </div>`
      : ""
  }`;
}

function proposals(items, { short, esc }) {
  return (
    items
      .slice(0, 4)
      .map(
        (p) => `
    <a class="topic" href="#${esc(p.id)}/discussion">
      <div class="small"><b>${esc(short(p))}</b> · ${esc(p.comments)} ${p.comments === 1 ? "comment" : "comments"}</div>
      ${esc(p.title)}<i aria-hidden="true">→</i>
    </a>`,
      )
      .join("") || "<p>No proposals are open for discussion.</p>"
  );
}

function composer(root, { user, login, esc, write, isCurrent, notify }) {
  document.title = "New topic · Citrate Commons";
  root.innerHTML = `<section class="narrow forum-compose">
    <a class="back" href="#discussions">← Community forum</a>
    <h1>New topic</h1>
    ${
      user
        ? `<form id="new-topic" class="card panel" method="post">
      <fieldset id="topic-fields">
        <div class="forum-subject">
          <label>Title<input name="title" required minlength="5" maxlength="140" placeholder="What would you like to discuss?"></label>
          <label>Category<select name="category">${options("General")}</select></label>
        </div>
        <label>Message<textarea name="text" required maxlength="4000" rows="8" aria-describedby="topic-limit"
          placeholder="Share the context and explain what feedback would help."></textarea></label>
        <div class="forum-meta small"><span>Signed in as ${esc(user.login)}</span><span id="topic-limit">0 / 4,000 characters</span></div>
        <p>Keep personal details, credentials and private conversations out of public posts.</p>
        <label class="forum-consent"><input type="checkbox" name="consent" required>
          <span>I agree to publish this topic with my public profile name or alias.</span>
        </label>
        <div class="row"><button class="button dark" id="publish-topic">Post topic publicly</button>
          <a class="more" href="#discussions">Cancel</a>
        </div>
      </fieldset>
      <p id="topic-error" role="alert"></p>
    </form>`
        : `<div class="card panel">
      <h2>Sign in to start a conversation</h2>
      <p>Anyone with a Citrate account can publish a topic or reply. Membership is optional.</p>
      ${login()}
    </div>`
    }
  </section>`;
  if (!user) return;

  const form = root.querySelector("#new-topic");
  const fields = root.querySelector("#topic-fields");
  const button = root.querySelector("#publish-topic");
  const error = root.querySelector("#topic-error");
  const { title, category, text, consent } = form.elements;
  const limit = root.querySelector("#topic-limit");
  text.oninput = () => {
    limit.textContent = text.value.length + " / 4,000 characters";
  };
  function invalid(input, message) {
    error.textContent = message;
    input.focus();
  }
  form.onsubmit = async (event) => {
    event.preventDefault();
    if (!isCurrent() || fields.disabled) return;
    if ([...title.value.trim()].length < 5 || title.value.length > 140)
      return invalid(title, "Use 5 to 140 characters for the title.");
    if (/[\p{Cc}\p{Cs}\u2028\u2029]/u.test(title.value))
      return invalid(title, "Use a single line without control characters for the title.");
    if (!categories.includes(category.value)) return invalid(category, "Choose a category.");
    if (!text.value.trim() || text.value.length > 4000)
      return invalid(text, "Write a message of up to 4,000 characters.");
    if (/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f\p{Cs}]/u.test(text.value))
      return invalid(text, "Remove unsupported control characters from your message.");
    if (!consent.checked) return invalid(consent, "Confirm that this topic can be published.");
    error.textContent = "";
    fields.disabled = true;
    button.textContent = "Posting…";
    try {
      const result = await write("topic", {
        title: title.value.trim(),
        category: category.value,
        text: text.value.trim(),
        consent: true,
      });
      if (!isCurrent()) return;
      location.hash = "topic/" + result.id;
      notify("Topic published.");
    } catch (err) {
      if (!isCurrent()) return;
      fields.disabled = false;
      button.textContent = "Post topic publicly";
      if (err.status === 401 || err.status === 403) {
        error.innerHTML = `Copy your draft before signing in again. ${login()}`;
      } else {
        error.textContent =
          err.status === 429
            ? "Posting limit reached. Try again later."
            : err.status === 400
              ? "Check the title, category and message for unsupported characters."
              : "We couldn’t confirm publication. Try again without changing the text to avoid a duplicate.";
      }
    }
  };
}

export async function mountForum(root, ctx, { tab }) {
  if (!ctx.isCurrent()) return;
  if (tab === "new") return composer(root, ctx);
  const query = forumQuery(tab);
  document.title = "Community forum · Citrate Commons";
  root.innerHTML = `<section class="forum">
    <div class="heading"><h1>Community forum</h1>
      <a class="button dark" href="#forum/new"><span aria-hidden="true">＋</span> New topic</a>
    </div>
    <p class="lead">Ask a question, share research or help another contributor. Anyone with a Citrate account can post.</p>
    <div class="grid">
      <section aria-label="Forum topics">
        <form id="forum-search" role="search" aria-label="Forum topics">
          <input type="search" name="q" aria-label="Search topics" placeholder="Search topics" maxlength="120" value="${ctx.esc(query.q)}">
          <select name="category" aria-label="Topic category"><option value="">All categories</option>${options(query.category)}</select>
          <button class="button outline">Search</button>
        </form>
        <div id="forum-topics"></div>
      </section>
      <aside aria-label="Related discussions">
        <section class="card feed">
          <div class="row"><h2>Proposal discussions</h2></div>
          <div id="forum-proposals"></div>
          <a class="more" href="#proposals">All proposals →</a>
        </section>
        <section class="card feed" id="github" aria-label="GitHub Discussions"></section>
        <a class="more" href="#radar">Ethereum Magicians on Ecosystem radar →</a>
      </aside>
    </div>
  </section>`;
  const form = root.querySelector("#forum-search");
  form.onsubmit = (event) => {
    event.preventDefault();
    if (!ctx.isCurrent()) return;
    const { q, category } = form.elements;
    const href = forumLink({ q: q.value.trim(), category: category.value });
    if (location.hash === href) return ctx.refresh();
    location.hash = href;
  };

  // Each source has its own loading and retry state. A slow feed never gates another.
  async function load(op, slot, label, render) {
    if (!ctx.isCurrent()) return;
    const node = root.querySelector(slot);
    node.innerHTML = `<p role="status">Loading ${label}…</p>`;
    try {
      // The shared GitHub loader populates its own node, including its offline link.
      if (op === "github") return await ctx.loadDiscussions();
      const data = await ctx.api(op, op === "forum" ? query : {});
      if (ctx.isCurrent()) node.innerHTML = render(data);
    } catch {
      if (!ctx.isCurrent()) return;
      node.innerHTML = `<div class="forum-failure" role="alert">Couldn’t load ${label}.
        <button class="more" id="retry-${op}">Try again</button></div>`;
      root.querySelector("#retry-" + op).onclick = () => load(op, slot, label, render);
    }
  }
  await Promise.all([
    load("forum", "#forum-topics", "forum topics", (data) => topics(data, query, ctx)),
    load("list", "#forum-proposals", "proposal discussions", (data) => proposals(data, ctx)),
    load("github", "#github", "GitHub Discussions"),
  ]);
}
