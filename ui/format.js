// SPDX-License-Identifier: Apache-2.0
// The public submission preview and server use the same wire format.
// Never trust the client preview. Validate again under the authenticated session.
export const tracks = ["Process", "Interface", "Protocol", "Research"];
export const origins = {
  human: "Human",
  assisted: "Human with AI assistance",
  directed: "Agent directed by a human",
  autonomous: "Agent with autonomous permission",
};
export const originFields = {
  human: [],
  assisted: ["assistance"],
  directed: ["agent", "principal", "scope"],
  autonomous: ["agent", "principal", "scope", "grant_ref", "expires"],
};
export const fieldLabels = {
  title: "Working title",
  summary: "Summary",
  body: "Problem and proposed change",
  assistance: "Material AI assistance",
  agent: "Agent and version",
  principal: "Accountable principal",
  scope: "Authorized scope",
  grant_ref: "Grant record ID",
  expires: "Grant expiry in UTC",
  test: "Example and acceptance test",
  plan: "Planning and affected projects",
  design: "Design and alternatives",
  model: "TLA+ model and configuration",
  verification: "Checks and contrary results",
  retrospective: "Retrospective",
  essay: "Research and essays",
};
export const evidenceFields = ["plan", "design", "model", "verification", "retrospective", "essay"];
export const limits = {
  title: 100,
  summary: 320,
  body: 5000,
  assistance: 512,
  agent: 120,
  principal: 120,
  scope: 512,
  grant_ref: 96,
  expires: 20,
  test: 1400,
  plan: 1400,
  design: 1800,
  model: 1400,
  verification: 1800,
  retrospective: 1400,
  essay: 1400,
};
const singleLine = new Set(["title", "summary", "agent", "principal", "grant_ref", "expires"]);

function requireFields(value, keys, optional = []) {
  if (
    value === null ||
    typeof value !== "object" ||
    Object.getPrototypeOf(value) !== Object.prototype ||
    keys.some((k) => !Object.hasOwn(value, k)) ||
    Object.keys(value).some((k) => !keys.includes(k) && !optional.includes(k))
  ) {
    throw new Error("Check the submission fields and the selected origin.");
  }
}

// These checks catch common copy mistakes only. Human review is required.
const sensitive =
  /-----BEGIN [A-Z ]*PRIVATE KEY-----|\b(?:github_pat_|gh[pousr]_|sk[-_](?:live[-_]|proj[-_])|xox[baprs]-)[\w-]{8,}|\bBearer\s+[\w./+-]{8,}|\beyJ[\w-]+\.[\w-]+\.[\w-]+|\b(?:access_token|client_secret|refresh_token|password|api_key|private_key|grant_token)["']?\s*[:=]\s*\S|:\/\/[^/\s:@]+:[^/\s@]+@|https?:\/\/communications\.citrate\.ai\/(?:w\/|invite)/iu;

function clean(key, input) {
  if (typeof input !== "string" || input.length > limits[key]) {
    throw new Error(fieldLabels[key] + " must be text up to " + limits[key] + " characters.");
  }
  const text = input.replace(/\r\n?/gu, "\n").trim();
  if (
    !/[^\s\p{Cf}]/u.test(text) ||
    /[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u2028\u2029\u202a-\u202e\u2066-\u2069\ud800-\udfff]/u.test(
      text,
    )
  ) {
    throw new Error("Check " + fieldLabels[key] + " for empty text or unsupported characters.");
  }
  if (singleLine.has(key) && /[\t\n]/u.test(text))
    throw new Error(fieldLabels[key] + " must fit on one line.");
  if (sensitive.test(text))
    throw new Error("Remove credentials, access grants and private channel links before sharing.");
  return text;
}

function checkGrant(trace) {
  // Match the Agentile intake clock. An opaque reference cannot establish a grant.
  if (
    !/^[a-zA-Z][a-zA-Z0-9_-]{0,23}[:/-][a-zA-Z0-9_-]{1,64}$/u.test(trace.grant_ref) ||
    /[a-zA-Z0-9]{32,}/u.test(trace.grant_ref)
  ) {
    throw new Error("Supply an opaque grant record ID such as policy-42, without the grant or a link.");
  }
  const expires = Date.parse(trace.expires);
  if (
    !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/u.test(trace.expires) ||
    !Number.isFinite(expires) ||
    new Date(expires).toISOString() !== trace.expires.slice(0, -1) + ".000Z" ||
    expires <= Date.now()
  ) {
    throw new Error("Enter a valid future grant expiry in UTC, using YYYY-MM-DDTHH:MM:SSZ.");
  }
}

export function normalizeDraft(input) {
  requireFields(input, ["title", "summary", "track", "origin", "body", "trace"]);
  const { track, origin } = input;
  if (!tracks.includes(track) || typeof origin !== "string" || !Object.hasOwn(origins, origin)) {
    throw new Error("Choose a track and an authorship origin.");
  }
  const title = clean("title", input.title);
  if (/@|[<>]|\bCIT[-\s]*\d+/iu.test(title.normalize("NFKC"))) {
    throw new Error(
      "Use an unnumbered title without tags or mentions. Cite existing proposals in the body.",
    );
  }
  const summary = clean("summary", input.summary);
  const body = clean("body", input.body);
  const required = [...originFields[origin], "test"];
  requireFields(input.trace, required, evidenceFields);
  const trace = {};
  for (const key of [...required, ...evidenceFields]) {
    if (Object.hasOwn(input.trace, key)) trace[key] = clean(key, input.trace[key]);
  }
  if (origin === "autonomous") checkGrant(trace);
  const draft = { title, summary, track, origin, body, trace };
  if (
    new TextEncoder().encode(JSON.stringify(draft)).length > 18 * 1024 ||
    formatSubmission(draft).length > 30000
  ) {
    throw new Error(
      "Shorten the proposal or reference a reviewed artifact. The record must fit within 18 KiB.",
    );
  }
  return draft;
}

export function validateSubmission(input) {
  requireFields(input, ["title", "summary", "track", "origin", "body", "trace", "consent"]);
  if (input.consent !== true)
    throw new Error("Confirm your right to share this proposal publicly before sending.");
  const { consent, ...draft } = input;
  return normalizeDraft(draft);
}

// Plain text only. Render this using textContent, never an HTML or Markdown parser.
export function formatSubmission({ track, origin, summary, body, trace }) {
  const sections = [
    "Citrate Commons · " + track + " · " + origins[origin],
    "Unnumbered idea submitted for discussion. Human review and registration remain open.",
  ];
  for (const [key, value] of Object.entries({ summary, body, ...trace })) {
    sections.push(
      fieldLabels[key] +
        "\n" +
        value
          .split("\n")
          .map((line) => "    " + line)
          .join("\n"),
    );
  }
  const missing = evidenceFields
    .filter((key) => !Object.hasOwn(trace, key))
    .map((key) => fieldLabels[key]);
  if (missing.length)
    sections.push("Evidence not supplied\n" + missing.map((label) => "    " + label).join("\n"));
  if (origin === "autonomous")
    sections.push(
      "A grant reference is a declaration. Its validity, scope and revocation still need review.",
    );
  return sections.join("\n\n");
}
