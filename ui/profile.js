// SPDX-License-Identifier: Apache-2.0
const profileURL = (id) => "https://commons.citrate.ai/#profile/" + id;
const kinds = {
  proposal: "Proposal",
  comment: "Proposal comment",
  topic: "Forum topic",
  reply: "Forum reply",
};

// Keep the export independent of account, activity and session response shapes.
export function profileDocument({ id, name, bio }) {
  return {
    "@context": "https://schema.org",
    "@type": "Person",
    name,
    description: bio,
    url: profileURL(id),
  };
}

function download(profile) {
  const data = JSON.stringify(profileDocument(profile), null, 2) + "\n";
  const url = URL.createObjectURL(new Blob([data], { type: "application/ld+json" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = "commons-profile.json";
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}

function entries(rows, { date, esc }, empty) {
  if (!rows.length) return `<p class="profile-empty">${empty}</p>`;
  return `<ol class="profile-items">${rows
    .map(
      ({ kind, href, title, author, created }) =>
        `<li><a href="${esc(href)}">
      <span class="small"><b>${author ? esc(author) + " replied" : kinds[kind]}</b> · ${esc(date(created))}</span>
      ${esc(title)}<i aria-hidden="true">→</i>
    </a></li>`,
    )
    .join("")}</ol>`;
}

function account({ user, esc, external }) {
  const submission = user.member
    ? "Active membership confirmed"
    : user.unavailable
      ? "Membership check unavailable"
      : "Requires active membership";
  const voting = user.voter
    ? "MemberSBTv2 #" + esc(user.voter.tokenId) + " on " + esc(user.voter.address)
    : user.unavailable
      ? "Voting check unavailable"
      : "Requires active membership and a live Core credential";
  return `<aside class="card panel profile-access"><h2>Your account</h2>
    <p>Signed in through Citrate Identity as <b>${esc(user.login)}</b>.</p>
    <dl><dt>Discussions</dt><dd>Start topics and reply</dd>
      <dt>Proposal submission</dt><dd>${submission}</dd>
      <dt>Voting</dt><dd>${voting}</dd></dl>
    <div class="row">${external("https://membership.citrate.ai/", "Membership")}
      <button class="button outline" id="profile-out">Sign out</button></div>
  </aside>`;
}

function editor(p, esc, login) {
  return `<form class="profile-editor" id="profile-form" hidden method="post" autocomplete="off">
    <fieldset>
      <legend>Edit profile</legend>
      <label>Display name <small>Up to 60 characters</small>
        <input name="display" maxlength="60" value="${esc(p.name)}">
      </label>
      <label>Bio <small>Up to 320 characters</small>
        <textarea name="bio" rows="3" maxlength="320">${esc(p.bio)}</textarea>
      </label>
      <p class="small">Use a name you’re comfortable sharing. Leave out email addresses, credentials and private information.</p>
      <label class="row"><input type="checkbox" name="published" ${p.published ? "checked" : ""} aria-describedby="profile-visibility">
        Publish my profile
      </label>
      <p id="profile-visibility">When published, anyone can see your name, bio and recent contributions. Past and future posts link to your profile. Uncheck and save to remove the links. Your posts stay public under your alias.</p>
      <div class="row"><button class="button dark" type="submit"></button>
        <button class="button outline" type="button" id="profile-cancel">Cancel</button>
      </div>
    </fieldset>
    <p role="alert"></p>
    <button class="more" id="profile-refresh" type="button" hidden>Reload saved profile</button>
    <div id="profile-reconnect" hidden>${login()}</div>
  </form>`;
}

function heading(p, { user, esc, login }, own) {
  const name = p.name || (own ? user.login : "Contributor");
  const label = own ? (p.published ? "YOUR PUBLIC PROFILE" : "YOUR PRIVATE HOME") : "PUBLIC PROFILE";
  return `<section class="card profile-head">
    <div class="profile-cover"><span class="profile-avatar" aria-hidden="true">${esc(Array.from(name)[0])}</span>
      <div><div class="kicker">${label}</div><h1 dir="auto">${esc(name)}</h1>
      ${p.bio ? `<p dir="auto">${esc(p.bio)}</p>` : ""}
      ${own && !p.published ? "<small>Your profile is private. Your posts still appear under your Commons alias.</small>" : ""}
      </div>
    </div>
    <div class="row profile-actions">
      ${own ? `<button class="button dark" id="profile-edit" aria-expanded="false" aria-controls="profile-form">${p.id ? "Edit profile" : "Set up profile"}</button>` : ""}
      ${own && p.published ? `<a class="more" href="#profile/${esc(p.id)}">View public profile →</a>` : ""}
      ${
        !own || p.published
          ? `<button class="button outline" id="profile-copy">Copy profile link</button>
        <button class="more" id="profile-download">Download JSON</button>
        <input id="profile-url" aria-label="Public profile URL" value="${esc(profileURL(p.id))}" readonly hidden>`
          : ""
      }
    </div>
    ${own ? editor(p, esc, login) : ""}
  </section>`;
}

function bindEditor(root, ctx, p) {
  const form = root.querySelector("#profile-form");
  const edit = root.querySelector("#profile-edit");
  const submit = form.querySelector('[type="submit"]');
  const fields = form.querySelector("fieldset");
  const alert = form.querySelector('[role="alert"]');
  const reload = form.querySelector("#profile-refresh");
  const reconnect = form.querySelector("#profile-reconnect");
  const { display, bio, published } = form.elements;
  const visibility = () => {
    display.required = published.checked;
    submit.textContent = published.checked
      ? p.published
        ? "Update public profile"
        : "Publish profile"
      : p.published
        ? "Unpublish profile"
        : "Save privately";
  };
  published.onchange = visibility;
  edit.onclick = () => {
    form.hidden = !form.hidden;
    edit.setAttribute("aria-expanded", String(!form.hidden));
    if (!form.hidden) display.focus();
  };
  form.querySelector("#profile-cancel").onclick = () => {
    form.reset();
    visibility();
    alert.textContent = "";
    reload.hidden = reconnect.hidden = true;
    edit.click();
    edit.focus();
  };
  reload.onclick = () => ctx.refresh();
  visibility();
  form.onsubmit = async (event) => {
    event.preventDefault();
    if (fields.disabled) return;
    if (published.checked && !display.value.trim()) {
      alert.textContent = "Add a display name before publishing.";
      display.focus();
      return;
    }
    const payload = {
      name: display.value,
      bio: bio.value,
      published: published.checked,
      version: p.version,
    };
    fields.disabled = edit.disabled = true;
    alert.textContent = "Saving profile…";
    reload.hidden = reconnect.hidden = true;
    try {
      await ctx.write("profile", payload);
    } catch (e) {
      if (!ctx.isCurrent()) return;
      fields.disabled = edit.disabled = false;
      reload.hidden = e.status !== 409;
      reconnect.hidden = e.status !== 401 && e.status !== 403;
      alert.textContent =
        e.status === 409
          ? "This profile changed. Copy any edits you want to keep before reloading."
          : e.status === 400
            ? "Check your name and bio for unsupported characters or email addresses."
            : e.status === 401 || e.status === 403
              ? "Your session changed. Sign in again before editing."
              : e.status === 429
                ? "Too many profile edits. Try again later."
                : "Couldn’t confirm this change. Retry or reload to check the saved profile.";
      return;
    }
    if (!ctx.isCurrent()) return;
    ctx.notify(payload.published ? "Your profile is public." : "Your profile is private.");
    await ctx.refresh();
  };
}

export async function mountProfile(root, ctx, id) {
  const own = !id;
  const { api, login, logout, isCurrent, notify, user } = ctx;
  if (own && !user) {
    root.innerHTML = `<section class="narrow"><h1>Your account</h1>${login()}</section>`;
    return;
  }
  let data;
  try {
    data = await (own ? api("dashboard") : api("profile", { id }));
  } catch (e) {
    if (!isCurrent()) return;
    if (own && (e.status === 401 || e.status === 403)) {
      root.innerHTML = `<section class="narrow"><h1>Sign in again</h1><p>Your session changed.</p>${login()}</section>`;
      return;
    }
    if (!own && e.status !== 404) throw e;
    root.innerHTML = own
      ? `<section class="narrow"><h1>Your home</h1><p>Your profile and activity are unavailable. <button class="more" id="profile-retry">Try again</button></p>${account(ctx)}</section>`
      : `<section class="narrow"><h1>Profile unavailable</h1><p>This link doesn’t point to a public profile.</p><a class="more" href="#discussions">Browse discussions →</a></section>`;
    if (own) {
      root.querySelector("#profile-out").onclick = logout;
      root.querySelector("#profile-retry").onclick = () => ctx.refresh();
    }
    return;
  }
  if (!isCurrent()) return;
  const p = own ? data.profile : data;
  document.title = (own ? "Your home" : p.name) + " · Citrate Commons";
  root.innerHTML = `<div class="profile-page${own ? "" : " narrow"}">
    ${own ? "" : '<a class="back" href="#discussions">← Discussions</a>'}
    ${heading(p, ctx, own)}
    <div class="${own ? "grid" : "participation"}">
      <div class="stack">
        ${
          own
            ? `<section class="card panel"><div class="heading"><h2>Replies to you</h2></div>
          <p class="small">Only you see this list. The replies are public in their original discussions.</p>
          ${entries(data.replies, ctx, "New responses to your topics, proposals and messages will appear here.")}</section>`
            : ""
        }
        <section class="card panel"><div class="heading"><h2>Recent contributions</h2></div>
          ${entries(data.activity, ctx, own ? "Your public posts and proposals will appear here." : "No public contributions yet.")}
          ${
            own
              ? `<div class="row profile-next"><a class="more" href="#forum/new">Start a topic →</a>
            <a class="more" href="#proposals">Browse proposals →</a></div>`
              : ""
          }
        </section>
      </div>
      ${own ? account(ctx) : ""}
    </div>
  </div>`;
  if (own) {
    root.querySelector("#profile-out").onclick = logout;
    bindEditor(root, ctx, p);
  }
  if (!own || p.published) {
    root.querySelector("#profile-download").onclick = () => download(p);
    root.querySelector("#profile-copy").onclick = async () => {
      try {
        await navigator.clipboard.writeText(profileURL(p.id));
        if (isCurrent()) notify("Profile link copied.");
      } catch {
        if (!isCurrent()) return;
        const url = root.querySelector("#profile-url");
        url.hidden = false;
        url.select();
        notify("Copy the selected link to share this profile.");
      }
    };
  }
}
