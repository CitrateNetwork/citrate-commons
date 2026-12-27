// SPDX-License-Identifier: Apache-2.0
import assert from "node:assert/strict";
import test from "node:test";
import { formatSubmission, validateSubmission } from "../lib/studio.mjs";
import { normalizeDraft, tracks, evidenceFields } from "../ui/format.js";

function example(overrides = {}) {
  return {
    title: "One record for appeals",
    summary: "Keep the first filing time.",
    body: "Start a review clock on receipt.",
    track: "Process",
    origin: "human",
    trace: { test: "Receive a filing during a vacancy and check its clock." },
    consent: true,
    ...overrides,
  };
}
const directed = {
  agent: "Example agent 1",
  principal: "Review operator",
  scope: "Draft a research note.",
};
const autonomous = { ...directed, grant_ref: "policy-42", expires: "2099-01-01T00:00:00Z" };
const modes = {
  human: {},
  assisted: { assistance: "An AI suggested examples. I checked the cases." },
  directed,
  autonomous,
};

test("local preview and server produce one normalized public record for all origin and track pairs", () => {
  for (const [origin, fields] of Object.entries(modes))
    for (const track of tracks) {
      const input = example({ origin, track, trace: { ...fields, test: "A\r\nB" } });
      const { consent, ...local } = input;
      const result = validateSubmission(input);
      assert.deepEqual(result, normalizeDraft(local));
      assert.equal(result.trace.test, "A\nB");
      assert.equal(Object.hasOwn(result, "consent"), false);
      const output = formatSubmission(result);
      assert.match(output, /Unnumbered idea/);
      for (const value of Object.values(fields)) assert.ok(output.includes(value));
      assert.equal(output.includes("revocation"), origin === "autonomous");
      assert.match(output, /Evidence not supplied/);
    }
});
test("every supplied evidence summary appears in the preview", () => {
  const trace = { test: "Check the result." };
  for (const key of evidenceFields) trace[key] = "Evidence for " + key;
  const output = formatSubmission(validateSubmission(example({ trace })));
  for (const value of Object.values(trace)) assert.ok(output.includes(value));
  assert.doesNotMatch(output, /Evidence not supplied/);
});
test("local drafts cannot supply consent or identity", () => {
  assert.throws(() => normalizeDraft(example()));
  for (const consent of [false, 1, "true", undefined, null, {}])
    assert.throws(() => validateSubmission(example({ consent })));
  for (const key of [
    "author",
    "id",
    "member",
    "status",
    "grant",
    "login",
    "revision",
    "expires",
    "account",
    "target",
    "__proto__",
  ]) {
    assert.throws(() => validateSubmission(example({ [key]: "injected" })));
  }
});
test("origin-specific controls reject missing, conflicting or extraneous data", () => {
  for (const [origin, fields] of Object.entries(modes)) {
    const trace = { ...fields, test: "Test." };
    for (const key of Object.keys(trace)) {
      const incomplete = { ...trace };
      delete incomplete[key];
      assert.throws(() => validateSubmission(example({ origin, trace: incomplete })));
    }
    for (const key of ["operator", "grant", "token", "__proto__", "toString", "constructor"]) {
      assert.throws(() => validateSubmission(example({ origin, trace: { ...trace, [key]: "hidden" } })));
    }
  }
  assert.throws(() => validateSubmission(example({ trace: { ...directed, test: "Check." } })));
  assert.throws(() =>
    validateSubmission(example({ origin: "directed", trace: { ...autonomous, test: "Check." } })),
  );
});
test("expired, invalid, unbounded or token-shaped grant metadata fails closed", () => {
  const check = (overrides) =>
    validateSubmission(
      example({
        origin: "autonomous",
        trace: { ...autonomous, ...overrides, test: "Exercise the case." },
      }),
    );
  for (const expires of [
    "2020-03-04T12:00:00Z",
    "2099-02-30T12:00:00Z",
    "2099-01-01",
    "still active",
    "2099-01-01T12:00:00+04:00",
  ]) {
    assert.throws(() => check({ expires }));
  }
  for (const grant_ref of [
    "https://example.com/grant?token=value",
    "raw grant",
    "{}",
    "a-" + "b".repeat(64),
  ]) {
    assert.throws(() => check({ grant_ref }));
  }
});
test("unknown keys, prototypes and non-text data cannot add claims", () => {
  for (const value of [
    null,
    undefined,
    {},
    [],
    false,
    5,
    Object.create(example()),
    "__proto__",
    "constructor",
    "toString",
  ]) {
    assert.throws(() => validateSubmission(value));
    for (const key of ["track", "origin", "trace"])
      assert.throws(() => validateSubmission(example({ [key]: value })));
    if (typeof value !== "string")
      for (const key of ["title", "summary", "body"])
        assert.throws(() => validateSubmission(example({ [key]: value })));
  }
});
test("single line, size, empty text, hidden controls and number claims are checked", () => {
  for (const title of [
    "x".repeat(101),
    "CIT-0008",
    "  ",
    "\u200b",
    "a\nb",
    "\u202ex",
    "@\u2066title",
    "<img>",
    "＠account",
    "\ud800",
  ]) {
    assert.throws(() => validateSubmission(example({ title })));
  }
  assert.equal(validateSubmission(example({ title: "  Example 🚀  " })).title, "Example 🚀");
  for (const summary of ["x".repeat(321), "line\nline", " ", "\u0000"])
    assert.throws(() => validateSubmission(example({ summary })));
  const full = example({ body: "a".repeat(5000) });
  assert.equal(validateSubmission(full).body.length, 5000);
  assert.throws(() => validateSubmission({ ...full, body: full.body + "!" }));
  assert.throws(() =>
    validateSubmission(example({ body: "言".repeat(5000), trace: { test: "言".repeat(1400) } })),
  );
});
test("common credential mistakes and private links are rejected without echo", () => {
  const values = [
    "Bearer " + "a".repeat(18),
    "api_key" + "=confidential",
    "-----BEGIN " + "PRIVATE KEY-----",
    "https://user:" + "pass@example.org",
    "https://communications.citrate.ai/w/private/comms/example",
  ];
  for (const value of values) {
    assert.throws(
      () => validateSubmission(example({ trace: { test: "Check.", essay: value } })),
      (error) => error.message.includes("Remove credentials") && !error.message.includes(value),
    );
  }
});
test("local JSON round-trip excludes consent and the final public text stays inert", () => {
  const normalized = validateSubmission(
    example({ body: "<a href='https://example.org'>X</a>\n\n## Notes" }),
  );
  const restored = normalizeDraft(JSON.parse(JSON.stringify(normalized)));
  assert.deepEqual(restored, normalized);
  assert.throws(() => validateSubmission(restored));
  assert.ok(formatSubmission(restored).includes("\n    ## Notes"));
});
