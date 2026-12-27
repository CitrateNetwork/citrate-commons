// SPDX-License-Identifier: Apache-2.0
function article(p, esc) {
  if (p.status === "Submitted") return `<div class="plain">${esc(p.body)}</div>`;
  return p.body
    .split(/\n\n+/)
    .map((line) =>
      line.startsWith("## ") ? `<h2>${esc(line.slice(3))}</h2>` : `<p class="plain">${esc(line)}</p>`,
    )
    .join("");
}

const choiceName = (choice) => choice === 1 ? "Support" : choice === -1 ? "Oppose" : "No vote";
const authorName = (c) => c.profile?.name || c.author;
const path = (p, topic) => topic ? "topic/" + p.id : p.id + "/discussion";
const link = (p, topic, id) => "#" + path(p, topic) + "/0/" + id;

export function messages(p, topic, anchor, { esc, date, byline, pager }) {
  const local = new Map(p.comments.map((c) => [c.id, authorName(c)]));
  return `<div id="composer" aria-live="polite">Checking sign-in…</div>
    ${p.comments.map((c) => `<article class="message${c.parent ? " response" : ""}${c.id === anchor ? " highlighted" : ""}"
      data-message="${esc(c.id)}" tabindex="-1">
      <div class="row">${byline(c)}<time datetime="${esc(c.created)}">${date(c.created)}</time></div>
      ${c.parent ? `<a class="context" href="${esc(link(p, topic, c.parent))}">↳ In reply to <bdi>${esc(local.get(c.parent) || c.parentAuthor || "an earlier post")}</bdi></a>` : ""}
      <p class="plain" dir="auto">${esc(c.body)}</p>
      <div class="row"><button type="button" data-reply="${esc(c.id)}" hidden>Reply</button>
        <a class="permalink" href="${esc(link(p, topic, c.id))}">Permalink</a></div></article>`).join("") ||
    `<p class="small">${p.total ? "No messages on this page." : "No responses yet. Start the conversation."}</p>`}
    ${pager(path(p, topic), p.offset, p.more)}`;
}

function compose(main, p, topic, ctx) {
  const { user, esc, login, write, notify, isCurrent } = ctx;
  const composer = main.querySelector("#composer");
  if (!user) {
    composer.innerHTML = `<p>Sign in to join this public conversation. No membership needed.</p>${login()}`;
    return;
  }
  const label = topic ? "Post reply" : "Post comment";
  composer.innerHTML = `<form id="comment">
    <div id="reply"></div>
    <textarea required maxlength="4000" aria-label="Your comment" aria-describedby="visibility"
      dir="auto" placeholder="Share a question, example or suggestion…" rows="3"></textarea>
    <div class="row"><small id="visibility">Public under your profile name or alias · ${esc(user.login)}</small>
      <div class="row"><small id="length">0 / 4000</small><button class="button dark" type="submit" disabled>${label}</button></div></div>
    <div class="post-error" role="alert"></div></form>`;
  const form = composer.querySelector("form");
  const text = form.querySelector("textarea");
  const submit = form.querySelector("[type=submit]");
  const reply = form.querySelector("#reply");
  const error = form.querySelector(".post-error");
  let parent = null;
  function target(c) {
    if (text.readOnly) return;
    parent = c?.id ?? null;
    reply.innerHTML = c
      ? `<div class="row"><span>Replying to <bdi>${esc(authorName(c))}</bdi></span><button type="button">Cancel reply</button></div>`
      : "";
    if (c) reply.querySelector("button").onclick = () => target(null);
    submit.textContent = parent ? "Post reply" : label;
    text.focus();
    form.scrollIntoView({ block: "center" });
  }
  for (const button of main.querySelectorAll("[data-reply]")) {
    button.hidden = false;
    button.onclick = () => target(p.comments.find((c) => c.id === button.dataset.reply));
  }
  text.oninput = () => {
    form.querySelector("#length").textContent = text.value.length + " / 4000";
    submit.disabled = !text.value.trim() || text.readOnly;
  };
  text.onkeydown = (event) => {
    if (event.key === "Enter" && (event.metaKey || event.ctrlKey) && !event.isComposing) {
      event.preventDefault();
      form.requestSubmit();
    }
  };
  form.onsubmit = async (event) => {
    event.preventDefault();
    if (submit.disabled || !text.value.trim()) return;
    error.textContent = "";
    submit.disabled = text.readOnly = true;
    submit.textContent = "Posting…";
    try {
      const result = await write(topic ? "reply" : "comment", {
        id: p.id, ...(topic ? {} : { revision: p.revision }), text: text.value.trim(), parent, consent: true,
      });
      if (!isCurrent()) return;
      notify(topic || parent ? "Reply posted." : "Comment posted.");
      location.hash = link(p, topic, result.comment);
    } catch (err) {
      if (!isCurrent()) return;
      submit.disabled = text.readOnly = false;
      submit.textContent = parent ? "Post reply" : label;
      error.textContent = err.status === 401 || err.status === 403
        ? "Your session changed. Copy your text before signing in again. "
        : err.status === 409
          ? "The conversation changed. Copy your text and refresh to check the post you’re replying to."
          : !err.status || err.status >= 500
            ? "We couldn’t confirm your post. Retry with the same text to avoid a duplicate."
            : err.message;
      if ([401, 403].includes(err.status)) error.insertAdjacentHTML("beforeend", login());
    }
  };
}

export function tally({ up, down }) {
  const total = up + down;
  return `<div class="balance"><span>↑ ${up} support</span><span>${down} oppose ↓</span></div>
    ${total ? `<progress aria-label="Support out of votes cast" max="${total}" value="${up}"></progress>` : '<div class="empty-meter"></div>'}`;
}
export function eligibility({ user, authIssue, login, external }) {
  if (authIssue) return '<p>Account verification is unavailable.</p><button class="more" data-recheck>Check again</button>';
  if (!user) return `<p>Sign in with a minted membership to vote.</p>${login()}`;
  if (user.unavailable) return '<p>Membership or network verification is unavailable. You can still comment.</p><button class="more" data-recheck>Check again</button>';
  if (!user.member || !user.voter) {
    const prompt = user.member
      ? "Link your Core address and mint your MemberSBTv2 to vote."
      : "Voting requires active membership and a MemberSBTv2 on your Core address.";
    return `<p>${prompt}</p>${external("https://membership.citrate.ai/", "Check membership")}`;
  }
  return "";
}

async function ballot(main, p, ctx) {
  const { api, write, modal, user, esc, isCurrent, notify } = ctx;
  const slot = main.querySelector("#ballot");
  const controls = slot.querySelector(".ballot-controls");
  controls.innerHTML = eligibility(ctx);
  const reload = () => location.reload();
  if (controls.querySelector("[data-recheck]")) controls.querySelector("[data-recheck]").onclick = reload;
  if (!user) return;
  if (controls.innerHTML) {
    const saved = document.createElement("p");
    saved.className = "small";
    controls.append(saved);
    try {
      const { choice } = await api("personal", { id: p.id });
      if (isCurrent()) saved.textContent = "Your saved choice · " + choiceName(choice);
    } catch {
      if (isCurrent()) saved.textContent = "Your saved choice is unavailable.";
    }
    return;
  }
  let vote;
  const fail = (err) => {
    controls.innerHTML = `<p role="alert">${esc(err.message)}</p>
      <button class="more">Refresh account and totals</button>`;
    controls.querySelector("button").onclick = reload;
  };
  function render() {
    controls.innerHTML = `<div class="choice-row">${[1, -1].map((n) =>
      `<button class="button ${n === vote.choice ? "dark" : "outline"}" data-choice="${n}"
       aria-pressed="${n === vote.choice}" ${n === vote.choice ? "disabled" : ""}>${n === 1 ? "↑" : "↓"} ${choiceName(n)}</button>`).join("")}</div>
      <div class="row your-vote"><span role="status">Your choice · ${choiceName(vote.choice)}</span>
      ${vote.choice ? '<button class="more" data-choice="0">Clear vote</button>' : ""}</div>`;
    for (const b of controls.querySelectorAll("[data-choice]")) {
      b.onclick = () => confirmVote(Number(b.dataset.choice));
    }
  }
  function confirmVote(choice) {
    const { voter } = user;
    const action = choice === 0 ? "Clear vote" : choiceName(choice);
    modal.setAttribute("aria-labelledby", "confirm-heading");
    modal.innerHTML = `<h2 id="confirm-heading">${action}${choice === 0 ? "?" : " this proposal?"}</h2>
      <p>${esc(p.title)} · revision <code>${esc(p.revision.slice(0, 12))}</code></p>
      <div class="citation">Verified Core address<div class="digest">${esc(voter.address)}</div>
      MemberSBTv2 #${esc(voter.tokenId)} · Chain ${esc(voter.chainId)}</div>
      <p>Commons records this address and token with your ballot. Only totals are public. No transaction or fee is required.</p>
      <div class="row"><button class="button outline" id="cancel" autofocus>Cancel</button>
      <button class="button dark" id="confirm">Confirm · ${action}</button></div>`;
    modal.showModal();
    const confirm = modal.querySelector("#confirm");
    modal.querySelector("#cancel").onclick = () => modal.close();
    confirm.onclick = async () => {
      if (confirm.disabled) return;
      confirm.disabled = true;
      modal.close();
      controls.innerHTML = '<p role="status">Verifying membership and saving…</p>';
      try {
        vote = await write("vote", {
          id: p.id, revision: p.revision, choice, version: vote.version, binding: user.binding, confirm: true,
        });
      } catch (error) {
        if (isCurrent()) fail(error.status ? error : Error("Couldn’t confirm your vote. Refresh to see what was saved."));
        return;
      }
      if (!isCurrent()) return;
      notify(choice ? "Vote saved · " + choiceName(choice) : "Your vote was cleared.");
      const counts = slot.querySelector(".tally");
      counts.textContent = "Updating totals…";
      try {
        const updated = await api("detail", { id: p.id });
        if (!isCurrent()) return;
        if (updated.revision !== p.revision) {
          counts.textContent = "";
          return fail(Error("The proposal has a new revision."));
        }
        counts.innerHTML = tally(updated);
      } catch {
        counts.textContent = "Vote saved. Refresh to see the latest totals.";
      }
      if (isCurrent()) render();
    };
  }
  controls.textContent = "Checking your ballot…";
  try {
    vote = await api("personal", { id: p.id });
    if (isCurrent()) render();
  } catch (err) {
    if (isCurrent()) fail(err);
  }
}

function proposal(p, tab, anchor, ctx) {
  const { esc, tags, date, external, byline, more } = ctx;
  const tabs = { proposal: "Proposal", discussion: "Discussion", vote: "Vote", comms: "Comms" };
  const voting = `<section id="ballot" class="card panel"><h2>Advisory vote</h2>
    <div class="tally">${tally(p)}</div>
    <div class="ballot-controls">Checking sign-in…</div>
    <p class="small">One choice per minted member on this revision. Only totals are public.</p>
    ${tab === "vote"
      ? `<p>Change or clear your vote at any time on this revision. Votes signal community sentiment. Editors handle approval.</p>${more(p.id + "/discussion", "Join the discussion")}`
      : more(p.id + "/vote", "How voting works")}</section>`;
  const section = {
    proposal: () => `<article class="card panel article">${article(p, esc)}
      <div class="row participation">${ctx.action("#" + p.id + "/discussion", "Discuss · " + p.total)}${more(p.id + "/vote", "Vote")}</div></article>`,
    discussion: () => `<section class="card panel conversation"><h2>Discussion <span>${p.total}</span></h2>${messages(p, false, anchor, ctx)}</section>`,
    comms: () => '<div id="piece">Opening Comms…</div>',
    vote: () => voting,
  };
  return `<a class="back" href="#proposals">← All proposals</a>${tags(p)}
    <h1>${esc(p.title)}</h1><p class="lead">${esc(p.summary)}</p>
    <div class="tabs">${Object.entries(tabs).map(([k, name]) =>
      `<a href="#${p.id}/${k}" ${k === tab ? 'class="on" aria-current="page"' : ""}>${name}${k === "discussion" && p.total ? " · " + p.total : ""}</a>`).join("")}</div>
    <div class="grid reading"><div>${section[tab]()}</div>
    <aside>${tab === "vote" ? "" : voting}
      <div class="card panel submission"><h3>Submission</h3><div class="row">${byline(p)}</div>
      <p>${esc(p.origin)} · ${date(p.created)}</p>
      <strong>Revision</strong><p class="digest">${esc(p.revision)}</p>
      ${(p.references || []).map((r) => `<p>${external(r.url, r.label)}</p>`).join("")}
      ${external("/api/commons?op=detail&id=" + p.id, "View JSON")}</div>
      ${tab === "discussion" ? '<div class="card feed participation" id="github">Reading GitHub Discussions…</div>' : ""}
    </aside></div>`;
}

export function mountCommunity(main, p, tab, anchor, ctx, ready, mountComms) {
  const { esc, byline, date } = ctx;
  const topic = tab === "topic";
  const conversation = topic || tab === "discussion";
  main.innerHTML = topic
    ? `<section class="narrow">
      <a class="back" href="#discussions">← Community forum</a>
      <div class="tags"><span class="badge">${esc(p.category)}</span></div>
      <h1>${esc(p.title)}</h1>
      <article class="card panel post"><div class="row">${byline(p)}<time datetime="${esc(p.created)}">${date(p.created)}</time></div>
      <p class="plain" dir="auto">${esc(p.body)}</p></article>
      <section class="card panel participation conversation"><h2>Replies <span>${p.total}</span></h2>
        ${messages(p, true, anchor, ctx)}</section></section>`
    : proposal(p, tab, anchor, ctx);
  if (tab === "discussion") ctx.loadDiscussions(p.id);
  if (anchor && conversation) {
    const target = main.querySelector(".highlighted");
    target?.focus({ preventScroll: true });
    target?.scrollIntoView({ block: "center" });
  }
  ready.then((active) => {
    if (!active.isCurrent()) return;
    if (conversation) compose(main, p, topic, active);
    if (!topic) ballot(main, p, active);
    if (tab === "comms") mountComms(main.querySelector("#piece"), { user: active.user, proposal: p });
  });
}
