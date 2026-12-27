// SPDX-License-Identifier: Apache-2.0
// An explicit user handoff. No relay credentials, discovery calls or message sync.
const workspaces = "https://communications.citrate.ai/w";
const channel = /^https:\/\/communications\.citrate\.ai\/w\/[a-z0-9](?:[a-z0-9-]{0,36}[a-z0-9])?\/comms\/[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const publicID = /^(?:CIT-[0-9]{4,}|IDEA-[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})$/;

export function channelURL(value) {
  return typeof value === "string" && channel.test(value) ? value : null;
}

export function proposalCitation({ id, title, revision }) {
  if (!publicID.test(id) || !/^[0-9a-f]{64}$/.test(revision) || typeof title !== "string") {
    throw new Error("Invalid public proposal");
  }
  const heading = title.replace(/[\s\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]+/gu, " ").trim();
  return [id + " · " + heading, "Revision " + revision, "https://commons.citrate.ai/#" + id].join("\n");
}

function element(tag, text, className) {
  const node = document.createElement(tag);
  if (text) node.textContent = text;
  if (className) node.className = className;
  return node;
}

function button(label, style) {
  const control = element("button", label, "button " + style);
  control.type = "button";
  return control;
}

function external(label, url) {
  const a = element("a", label, "button outline");
  a.target = "_blank";
  a.rel = "noopener noreferrer";
  a.referrerPolicy = "no-referrer";
  a.href = url;
  return a;
}

function personalShortcut() {
  const details = element("details");
  details.append(
    element("summary", "Use a channel I already belong to"),
    element("p", "Paste a channel link from Citrate Comms, without an invitation or access code. The link stays in this view until you remove it, leave or reload.", "small")
  );
  const input = element("input");
  input.type = "text";
  input.autocomplete = "off";
  input.spellcheck = false;
  input.autocapitalize = "off";
  input.placeholder = workspaces + "/…/comms/…";
  input.setAttribute("aria-label", "Personal channel URL");
  const attach = button("Use this channel", "outline");
  const fields = element("div", "", "tools");
  const status = element("p", "", "small");
  status.setAttribute("role", "status");
  fields.append(input, attach);
  details.append(fields, status);
  function connect() {
    const link = channelURL(input.value);
    input.value = "";
    if (!link) {
      status.textContent = "Use the exact channel URL from communications.citrate.ai. Invitations and extra parameters are excluded.";
      input.focus();
      return;
    }
    const open = external("Open my channel ↗", link);
    const remove = button("Remove shortcut", "outline");
    remove.addEventListener("click", () => {
      open.removeAttribute("href");
      fields.replaceChildren(input, attach);
      status.textContent = "Shortcut removed.";
      input.focus();
    });
    fields.replaceChildren(open, remove);
    status.textContent = "Only you can see this shortcut. Comms will check your access.";
    open.focus();
  }
  attach.addEventListener("click", connect);
  input.addEventListener("keydown", event => {
    if (event.key === "Enter" && !event.isComposing) {
      event.preventDefault();
      connect();
    }
  });
  return details;
}

export function mountComms(container, { user, proposal }) {
  const citation = proposalCitation(proposal);
  const panel = element("section", "", "card panel");
  const preview = element("div", "", "citation");
  const [title, revision, url] = citation.split("\n");
  preview.append(element("strong", title), element("p", revision, "small"), element("p", url, "small"));
  const actions = element("div", "", "row actions");
  const copy = button("Copy proposal reference", "dark");
  const status = element("p", "", "small");
  status.setAttribute("role", "status");
  copy.addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(citation);
      status.textContent = "Reference copied. Choose a channel and paste it there when you’re ready.";
    } catch {
      const manual = element("textarea");
      manual.readOnly = true;
      manual.rows = 5;
      manual.value = citation;
      manual.setAttribute("aria-label", "Proposal reference to copy manually");
      status.replaceChildren(element("span", "Select and copy this reference manually."), manual);
      manual.select();
    }
  });
  actions.append(copy, external("Open Citrate Comms ↗", workspaces));
  panel.append(
    element("h2", "Discuss in Citrate Comms"),
    element("p", "Copy the public reference below, then share it in a workspace you trust. Nothing is posted automatically."),
    preview, actions, status
  );
  if (user) panel.append(personalShortcut());
  panel.append(element("p", "Messages stay in Comms. To contribute to the public review, post a summary in Discussion with the participants’ permission.", "small"));
  container.replaceChildren(panel);
}
