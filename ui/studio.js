// SPDX-License-Identifier: Apache-2.0
import {
  tracks,
  origins,
  originFields,
  fieldLabels,
  evidenceFields,
  limits,
  normalizeDraft,
  formatSubmission,
} from "./format.js";

const descriptions = {
  title: "Use a short, unnumbered title. Editors assign numbers later.",
  summary: "What would change for a developer or participant?",
  body: "Explain the problem, the affected interface and the decision you want reviewed.",
  assistance: "Describe the tools used and what the human author verified.",
  agent: "Identify the agent that prepared the work.",
  principal: "Use a public name or role authorized for attribution.",
  scope: "What was the agent permitted to do, and where did its authority end?",
  grant_ref:
    "Use a public record ID such as policy-42. Never paste the grant, a token or a private URL.",
  expires: "Enter the grant expiry as YYYY-MM-DDTHH:MM:SSZ.",
  test: "Give a concrete input, the expected result and an observation that would disprove your claim.",
  plan: "Which projects and interfaces change? Include owners, dependencies and a rollback plan.",
  design: "Describe the trade-offs you considered, including keeping the current behavior.",
  model:
    "Cite a public specification and configuration at a fixed revision. State the invariant and model bounds.",
  verification: "Describe actual test runs, failures, limits and unresolved discrepancies.",
  retrospective: "Which observation changed the design? What remains uncertain?",
  essay: "Cite public research, essays or prior work. Summarize how they influenced this proposal.",
};
const multiline = {
  body: 6,
  assistance: 3,
  scope: 3,
  test: 3,
  ...Object.fromEntries(evidenceFields.map((k) => [k, 3])),
};

// All author-supplied text and account labels stay out of HTML parsing.
function node(tag, text, cls) {
  const element = document.createElement(tag);
  if (text !== undefined) element.textContent = text;
  if (cls) element.className = cls;
  return element;
}
function button(text, cls, callback) {
  const control = node("button", text, cls);
  control.type = "button";
  control.addEventListener("click", callback);
  return control;
}
function link(label, url) {
  const a = node("a", label, "studio-link");
  a.href = url;
  return a;
}
function field(name, required = true) {
  const label = node("label", fieldLabels[name]);
  const input = node(multiline[name] ? "textarea" : "input");
  if (multiline[name]) input.rows = multiline[name];
  input.name = name;
  input.maxLength = limits[name];
  input.required = required;
  const help = node("span", descriptions[name], "studio-hint");
  help.id = "studio-help-" + name;
  input.setAttribute("aria-describedby", help.id);
  label.append(input, help);
  return label;
}
function choice(name, text, options) {
  const label = node("label", text);
  const select = node("select");
  select.name = name;
  select.required = true;
  for (const [value, title] of [["", "Choose one"], ...options]) {
    const option = node("option", title);
    option.value = value;
    select.append(option);
  }
  label.append(select);
  return label;
}

export function mountStudio(container, { user, submit, onCancel }) {
  const canSubmit = user?.member === true && typeof user.login === "string" && !!user.login.trim();
  const studio = node("section", undefined, "studio");
  const intro = node("div", undefined, "studio-intro");
  intro.append(
    node("h1", "Proposal studio"),
    node(
      "p",
      "Start an unnumbered proposal for public discussion. Anyone can prepare a draft. Active paid members can submit it.",
    ),
  );
  const steps = node("ol", undefined, "studio-steps");
  steps.setAttribute("aria-label", "Proposal progress");
  const form = node("form", undefined, "studio-card");
  form.autocomplete = "off";
  form.noValidate = true;
  const pages = ["Proposal", "Evidence", "Preview"].map((name, index) => {
    const step = node("li", name);
    step.prepend(node("span", index + 1));
    steps.append(step);
    const page = node("section");
    page.tabIndex = -1;
    page.setAttribute("aria-label", name);
    form.append(page);
    return page;
  });
  const [compose, evidence, preview] = pages;
  const access = node("div", undefined, "studio-info");
  const readDraft = node("input");
  readDraft.type = "file";
  readDraft.accept = "application/json,.json";
  readDraft.hidden = true;
  access.append(
    node(
      "span",
      "Drafts stay in this tab until you download or submit. Keep secrets, personal details and private material out.",
    ),
    button("Open local draft", "studio-link", () => readDraft.click()),
    readDraft,
  );
  const choices = node("div", undefined, "studio-selects");
  choices.append(
    choice(
      "track",
      "Track",
      tracks.map((item) => [item, item]),
    ),
    choice("origin", "Authorship", Object.entries(origins)),
  );
  const provenance = node("div", undefined, "studio-provenance");
  compose.append(access, field("title"), choices, provenance, field("summary"), field("body"));
  const input = (key) => form.elements.namedItem(key);
  function originsChanged() {
    provenance.replaceChildren(...(originFields[input("origin").value] || []).map((k) => field(k)));
  }
  input("origin").addEventListener("change", originsChanged);

  const notes = node("details", undefined, "studio-records");
  notes.append(
    node("summary", "Attach Agentile records · optional"),
    node(
      "p",
      "Share public references or short summaries. Leave unavailable records blank so readers know what still needs checking.",
    ),
  );
  notes.append(...evidenceFields.map((key) => field(key, false)));
  evidence.append(node("h2", "How could someone check this?"), field("test"), notes);

  const audience = node("div", undefined, "studio-audience");
  audience.append(
    node("strong", "Visible to everyone on commons.citrate.ai"),
    node(
      "p",
      canSubmit
        ? "Submitting as " +
            user.login +
            " through Citrate Identity. The selected origin describes who developed the proposal. Anyone can read and copy the result."
        : "This is a local preview. Sign in with an active paid membership to submit.",
    ),
  );
  const title = node("h2");
  const body = node("div", undefined, "studio-preview");
  preview.append(audience, title, body);
  const confirm = node("input");
  confirm.type = "checkbox";
  const allow = node("label", undefined, "studio-confirm");
  allow.append(
    confirm,
    node(
      "span",
      "I have the right to share this proposal publicly. I checked the content and attribution and removed all secrets and private data.",
    ),
  );
  if (canSubmit) preview.append(allow);
  else {
    const join = node("div", undefined, "studio-join");
    join.append(
      node("p", "Download your draft before leaving. Use Open local draft to resume after signing in."),
    );
    if (!user) join.append(link("Sign in with Citrate Identity", "/auth/login"));
    join.append(link("Federation membership", "https://membership.citrate.ai/"));
    preview.append(join);
  }

  let index = 0,
    pending = false,
    done = false,
    reviewed = null;
  const message = node("p", undefined, "studio-warning");
  message.setAttribute("role", "alert");
  const notice = node("p", undefined, "studio-notice");
  notice.setAttribute("role", "status");
  const footer = node("div", undefined, "studio-actions");
  function show(next, focus = true) {
    index = next;
    message.textContent = "";
    notice.textContent = "";
    confirm.checked = false;
    publish.disabled = true;
    pages.forEach((page, n) => {
      page.hidden = n !== index;
      const stage = steps.children[n];
      stage.removeAttribute("aria-current");
      if (index === n) stage.setAttribute("aria-current", "step");
    });
    previous.textContent = index ? "Back" : "Cancel";
    nextStep.textContent = index ? "Preview proposal" : "Add evidence";
    nextStep.hidden = index === 2;
    download.hidden = index !== 2;
    publish.hidden = index !== 2 || !canSubmit;
    if (focus) pages[index].focus();
  }
  function assemble() {
    const origin = input("origin").value;
    const value = (key) => input(key).value;
    const keys = [...(originFields[origin] || []), "test", ...evidenceFields];
    const trace = Object.fromEntries(keys.filter((k) => value(k).trim()).map((k) => [k, value(k)]));
    return normalizeDraft({
      track: value("track"),
      origin,
      title: value("title"),
      summary: value("summary"),
      body: value("body"),
      trace,
    });
  }
  function advance() {
    if (index === 2 || pending || done) return;
    for (const control of pages[index].querySelectorAll("[required]")) {
      if (!control.value.trim()) {
        message.textContent = "Complete the required fields to continue.";
        control.focus();
        return;
      }
    }
    if (index === 0) return show(1);
    try {
      reviewed = assemble();
      title.textContent = reviewed.title;
      body.textContent = formatSubmission(reviewed);
      show(2);
    } catch (error) {
      message.textContent = error.message;
    }
  }
  const previous = button("Cancel", "studio-back", () => {
    if (!pending && !done) {
      if (index) show(index - 1);
      else if (
        (!input("title").value && !input("body").value) ||
        window.confirm("Discard this local draft?")
      )
        onCancel();
    }
  });
  const nextStep = button("Add evidence", "studio-primary", advance);
  const download = button("Download draft", "studio-link", () => {
    if (index !== 2 || !reviewed) return;
    const url = URL.createObjectURL(
      new Blob([JSON.stringify(reviewed, null, 2) + "\n"], { type: "application/json" }),
    );
    const a = node("a");
    a.href = url;
    a.download = "citrate-proposal.json";
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
  });
  const publish = button("Submit publicly", "studio-primary", async () => {
    if (pending || done || index !== 2 || !canSubmit || !confirm.checked || !reviewed) return;
    let current;
    try {
      current = assemble();
      if (JSON.stringify(reviewed) !== JSON.stringify(current))
        throw new Error("Preview the changed proposal again.");
    } catch (error) {
      show(0);
      message.textContent = error.message;
      return;
    }
    pending = true;
    previous.disabled = confirm.disabled = publish.disabled = true;
    message.textContent = "";
    notice.textContent = "Submitting your proposal…";
    try {
      await submit({ ...current, consent: true });
      done = true;
      notice.textContent = "Proposal submitted.";
    } catch (error) {
      message.textContent =
        error.message ||
        "Submission could not be confirmed. Check the discussion list before trying again.";
      notice.textContent = "";
      confirm.checked = false;
      previous.disabled = confirm.disabled = false;
    } finally {
      pending = false;
    }
  });
  confirm.addEventListener("change", () => {
    publish.disabled = !confirm.checked || pending || done;
  });
  // Opening a JSON draft only fills local fields. Consent is never restored.
  readDraft.addEventListener("change", async () => {
    const file = readDraft.files[0];
    if (!file || index !== 0 || pending || done) return;
    readDraft.value = "";
    try {
      if (file.size > 64 * 1024) throw new Error();
      const draft = normalizeDraft(JSON.parse(await file.text()));
      if (index !== 0 || pending || done) return;
      if (
        (input("title").value || input("body").value) &&
        !window.confirm("Replace the current draft with this local file?")
      )
        return;
      for (const key of ["title", "summary", "track", "origin", "body"]) input(key).value = draft[key];
      originsChanged();
      for (const key of ["test", ...evidenceFields, ...originFields[draft.origin]])
        input(key).value = draft.trace[key] || "";
      notes.open = evidenceFields.some((k) => !!draft.trace[k]);
      show(0);
      notice.textContent = "Draft opened locally. Review all fields before sharing.";
    } catch {
      message.textContent = "Choose a valid Commons draft JSON file with current authorization details.";
    }
  });
  form.addEventListener("submit", (e) => {
    e.preventDefault();
    advance();
  });
  footer.append(previous, download, nextStep);
  if (canSubmit) footer.append(publish);
  form.append(message, notice, footer);
  studio.append(intro, steps, form);
  container.replaceChildren(studio);
  show(0, false);
}
