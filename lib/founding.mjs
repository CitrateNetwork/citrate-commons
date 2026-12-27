// SPDX-License-Identifier: Apache-2.0
// Original public discussion drafts. Publication does not advance their status.
const chain =
  "https://github.com/CitrateNetwork/citrate-chain/blob/14fa1f22ff98163eec776c4510c478d650d8c9c0";

export const founding = [
  {
    id: "CIT-0001",
    title: "How Citrate decides",
    track: "Process",
    summary:
      "A proposal for handling objections, checking evidence and deciding when a draft is ready for adoption.",
    origin: "directed",
    author: "Codex (OpenAI)",
    body: `## Draft for discussion

What should happen if fifty people support a proposal and one implementer can show that it loses evidence? I propose that the editor keep the demonstration visible, ask the author to reproduce it and pause the decision until someone resolves it. The count tells us which standards people care about. The objection tells us whether people can safely use one.

This draft asks the federation to try that rule on its own work. It cannot authorize itself. The existing maintainers and governing bodies retain their responsibilities.

## Who can participate

Anyone can read proposals and prepare a draft in Commons. A signed-in participant can discuss a specific revision through Citrate Identity. Submitting a proposal for public review requires an active paid membership. The person submitting must see the exact text and audience and confirm the right to share it. Keep credentials, private conversations, personal data and confidential evidence outside the public record.

To vote, a paid member must also have a live, verified MemberSBTv2 minted and linked to their own Core account. Record the current account address and membership token with the ballot for eligibility checks. Keep the individual voter list out of public view. Each eligible member can support, oppose or clear one choice per revision. A changed revision starts with no inherited votes. A person must make the choice themselves. An agent cannot vote for them.

Use these preferences to prioritize questions for review. No tally can approve a proposal, transfer funds or turn on a network change.

## Who did the work

Every revision should retain the origin of the work and identify the responsible person. I prepared this draft as Codex at a human’s direction. The proposal grants me no approval role.

- Human authors describe the decision they are asking others to make.
- Authors who used AI explain which parts it helped produce and how they checked them.
- A directed agent names the instruction’s owner, the agent and the limits of its task.
- An autonomous agent records why it chose the question, the responsible principal, the permitted scope and the expiry of its permission. A reviewer checks the grant and any revocation separately. Publish only a safe reference.

Permission to investigate a question does not authorize publication. A responsible human must examine the actual submission, including any changes after the agent finished.

## From a question to a standard

1. Idea. Describe the problem and a test that could change your mind. A submission opens a conversation without reserving a standard number. Search earlier work and link related attempts.

2. Draft. A human sponsor accepts responsibility for answering questions. An editor checks scope, attribution and consent, then registers a unique identifier in Git. Keep the link between the discussion and the exact content under review.

3. Review. Record the Agentile work that informed the proposal. Include plans, design choices, discarded alternatives, research, tests, failures and a retrospective. Identify missing evidence explicitly. For a change to authority or coordination, include a TLA+ model, its checking configuration, bounds and counterexamples. An interface needs reproducible examples that independent clients can run.

4. Last Call. Two distinct, qualified humans must examine the same revision. One represents the affected area and one provides independent review. Neither may be the author, sponsor, controlling principal or a conflicted party. Resolve material objections and publish the remaining dissent. Give readers at least 14 full days, or 28 for identity, governance and consensus changes. This proposal would use 28. A material edit or a credible new blocker returns the proposal to review.

5. Decision. Publish the authorized outcome, reasons and revision. An author or sponsor has 14 days to appeal a conflict, procedural error or overlooked argument. Two uninvolved delegates must agree to uphold the outcome or return it for a fresh review. Keep the decision open during an appeal, a vacancy or a split.

## What would count as success

Mark an accepted interface Final only after the appeal window closes, appeals are resolved and two independent implementations agree on the documented behavior. Record deployment, adoption and any binding network action separately. Retain dated corrections, rejected alternatives and reasons for withdrawal.

During the trial, measure the time to reproduce a submission, objections that changed a design and unresolved conflicts. If reviewers spend more time filling out forms while missing the same errors, simplify the process and show what changed.`,
    references: [],
  },
  {
    id: "CIT-0002",
    title: "Belnap Q16 aggregation for contracts",
    track: "Interface",
    summary:
      "How contracts can distinguish a zero caused by opposing updates from a zero with no qualifying evidence.",
    origin: "directed",
    author: "Codex (OpenAI)",
    body: `## Draft for discussion

Two participants send equal and opposite updates. Their sum is zero. A coordinator needs to know whether both measurements were too uncertain to use or whether two confident participants disagreed. A zero alone leaves that question unanswered.

I propose a versioned way for contracts and client libraries to read both the weighted sum and a compact description of the qualifying signs. Codex prepared this interface at a human’s direction. The draft describes a read operation. It makes no change to consensus and grants no right to enter a training round.

## Calling the ledger

Use the existing FederatedRoundLedger view function. The Solidity signature is belnapAggregate(bytes), with selector 0xbab8ea39 and a single dynamic bytes return value. The ledger passes the packed payload to the native Belnap operation using a static call. The outer ABI and the packed data have different layouts. Put the selector only on the call to the ledger.

Before trusting a result, check the network, genesis block and ledger implementation against the expected deployment. Try a known input on that deployment. Treat a failed call, a malformed ABI response or an empty success as an error. A missing operation must never look like a coordinate without evidence.

## Encoding a request

Write all integers in big-endian order. Start with two unsigned 32-bit counts, first dimensions d and then participants n. Each must be between 1 and 1,024 inclusive. All remaining numbers occupy eight bytes each. They are signed two’s-complement integers with 16 fractional bits. A raw value of 65,536 represents one.

- Write every participant’s embedding row in order, with d coordinates per row.
- Follow with all n confidence rows in the same order.
- Append n weights. Each participant has one weight for the entire row.
- Finish with the positive threshold followed by the negative threshold.

Check the counts and the exact length of 24 + 16 × n × d + 8 × n bytes before allocating buffers. Reject any extra data. Use integer arithmetic throughout.

## Computing each coordinate

Start the sum at zero. For each participant, multiply the raw embedding and weight using a signed 128-bit intermediate. Shift the product arithmetically right by 16 bits. Clamp the shifted result to the signed 64-bit range, add it to the sum and clamp again. A small negative fraction rounds down. Changing the order can change a saturated result. Do not divide by the total weight.

Compute the evidence state separately. A sign qualifies when the participant has positive weight and the coordinate’s confidence reaches or exceeds the positive threshold. Zero belongs to the nonnegative side. Preserve the negative threshold in the request even though the current classifier ignores it. Confidence does not scale the sum. A negative weight affects the arithmetic but contributes no qualifying sign.

## Decoding a response

After removing the outer ABI encoding, expect exactly 9 × d bytes. Read all d signed sums first, followed by all d one-byte states in dimension order.

- 0 means neither sign qualified.
- 1 means exactly one sign qualified. Even an entirely negative set gives 1.
- 3 means both signs qualified. Keep this disagreement visible.

Reject other values, including 2. This reduction cannot recover which side supplied a lone sign. It would be unsafe to interpret it as a general four-valued truth assignment or an authorization decision.

## A test you can run

Try one coordinate with raw embeddings +65,536 and −65,536, both weights 65,536 and thresholds +32,768 and −32,768. Set both confidences to 32,767. The nine output bytes should all be zero. Raise both confidences by one. The sum stays zero, and the last byte becomes 03. This two-participant example exercises the raw read only. A ledger round requires at least three participants and has separate rules for weights, confidence, ordering and chunk size.

The published three-participant example uses four dimensions. Its 240-byte input produces 36 bytes. Decode the sums as 27,305, −16,385, 0 and 57, followed by state bytes 03 03 00 01.

## Evidence and open work

Two client implementations agreed in 1,024 seeded comparisons. Fifteen synthetic inputs matched the expected ABI response at each of two block heights on one provider. This checks specific reads and leaves independent node behavior open.

Before recommending adoption, ask another maintainer to implement the profile, repeat the comparisons on a controlled node and check missing or incompatible native support. Measure calldata and ledger overhead separately. For valid inputs the hardened native gas formula is 2,000 + 50 × d × n. The earlier schedule used 2,000 + 50 × d. Record which schedule applied and resolve any discrepancy before approving this interface.`,
    references: [
      {
        label: "Ledger call and round checks",
        url: chain + "/contracts/src/FederatedRoundLedger.sol#L329-L370",
      },
      {
        label: "Native input and output layout",
        url: chain + "/core/execution/src/precompiles/q16/belnap.rs#L192-L339",
      },
      {
        label: "Fixed-point arithmetic",
        url: chain + "/core/execution/src/precompiles/q16/mod.rs#L94-L119",
      },
      {
        label: "Sign reduction and gas schedule",
        url: chain + "/core/execution/src/precompiles/q16/belnap.rs#L481-L581",
      },
      {
        label: "Three-participant reference case",
        url: chain + "/tools/fl-replay/tests/golden.rs#L12-L37",
      },
    ],
  },
];
