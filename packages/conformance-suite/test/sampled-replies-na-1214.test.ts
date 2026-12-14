// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// A run is a sample. A rule whose condition is "a record carries evidence" is "Not applicable, the condition did not
// arise in the sampled replies" only when the replies this run recorded show it: decoded client list and detail reads
// that carried no evidence item (an empty array reads as none, Core 416). Never from a declaration or a static row,
// never from silence; any reply that delivers an item turns the rules back to be measured.
//
// Table: reply state -> outcome of each of 4.7-2, 4.7-4, 4.7-11, 4.7-24.
//   no member on every sampled read          -> not-applicable, citing both reads
//   empty array on every sampled read        -> not-applicable
//   an item on the list read                 -> measured (never not-applicable)
//   an item on the detail read only          -> measured
//   list read refused or unscripted (no 200) -> not decided, never not-applicable
//   detail read names another record         -> not decided, never not-applicable

import assert from "node:assert/strict";
import { it } from "node:test";
import type { SeededStream, TargetAdapter } from "../src/harness/adapter.ts";
import { startClientFixture } from "../src/harness/client-adapter.ts";
import { requirementRecord } from "../src/requirements/records/index.ts";
import { RECORD_WIRE_CASES } from "../src/tests/record-wire.ts";
import { TOKEN_LIFECYCLE_CASES } from "../src/tests/token-family.ts";
import type { Script } from "./fixtures/scripted-target.ts";
import { jsonReply, runAgainstScript } from "./fixtures/scripted-target.ts";
import { runLegacyFamilyAssertions } from "./legacy-outcome-kit.ts";

const SERVED_EVIDENCE = "RS-28/served-evidence-stays-inside-record-envelope";
const RULES = ["4.7-2", "4.7-4", "4.7-11", "4.7-24"] as const;
const stream: SeededStream = {
  name: "s",
  fields: ["a"],
  primaryKey: ["id"],
  recordCount: 1,
  semantics: "append_only",
};
const row = { object: "record", id: "r1", instance_id: "i1", stream: "s", data: { a: 1 } };
const item = {
  id: "item",
  type: "https://fixture.invalid/evidence",
  attester: { role: "source", id: "attester" },
  covers: ["/a"],
  proof: { digest: "shape-only" },
};
const target = (): Partial<TargetAdapter> => ({
  issueGrant: () => Promise.resolve({ accessToken: "client", grantId: "g", streams: [] }),
});
const reads =
  (list: Record<string, unknown>, detail: Record<string, unknown> = list): Script =>
  (request) =>
    request.path === "/v1/streams/s/records"
      ? jsonReply({ object: "list", data: [list], has_more: false })
      : request.path === "/v1/streams/s/records/r1"
        ? jsonReply(detail)
        : null;

const caseOf = () => {
  const found = RECORD_WIRE_CASES.find(({ caseId }) => caseId === SERVED_EVIDENCE);
  assert.ok(found);
  return found;
};
const run = (script: Script) => runAgainstScript(caseOf(), script, target, [stream]);
const outcomes = (result: Awaited<ReturnType<typeof run>>) =>
  RULES.map((id) => [id, result.byRecord?.[id]?.outcome] as const);

for (const [label, served] of [
  ["no evidence member", row],
  ["an empty evidence array", { ...row, evidence: [] }],
] as const) {
  it(`${label} on every sampled read: the four rules are Not applicable, citing the reads that showed it`, async () => {
    const result = await run(reads(served));
    for (const id of RULES) {
      const own = result.byRecord?.[id];
      assert.equal(own?.outcome, "not-applicable", `${id}: ${JSON.stringify(own)}`);
      const { trigger } = requirementRecord(id);
      assert.ok(trigger.kind !== "unconditional");
      assert.deepEqual(own.applicability?.condition, { coreLine: trigger.coreLine, condition: trigger.condition }, id);
      assert.match(own.applicability?.evidence?.[0]?.observation ?? "", /no evidence item/u, id);
      // The list read and the detail read are both cited.
      assert.equal(own.evidence?.length, 2, id);
      const urls = own.evidence?.map(({ request }) => request.url) ?? [];
      assert.ok(urls[0]?.includes("/records?"), id);
      assert.ok(urls[1]?.includes("/records/"), id);
    }
  });
}

it("an item on the list read leaves the four rules to be measured", async () => {
  const result = await run(reads({ ...row, evidence: [item] }));
  for (const [id, outcome] of outcomes(result)) {
    assert.notEqual(outcome, "not-applicable", id);
  }
  assert.equal(result.byRecord?.["4.7-2"]?.outcome, "pass");
  assert.equal(result.byRecord?.["4.7-4"]?.outcome, "pass");
});

it("an item on the detail read alone withdraws Not applicable", async () => {
  const result = await run(reads(row, { ...row, evidence: [item] }));
  for (const [id, outcome] of outcomes(result)) {
    assert.notEqual(outcome, "not-applicable", id);
  }
});

it("no decided reads: Not applicable is never inferred from silence", async () => {
  const unscripted = await run(() => null);
  for (const [id, outcome] of outcomes(unscripted)) {
    assert.notEqual(outcome, "not-applicable", id);
  }
  const refused = await run((request) =>
    request.path === "/v1/streams/s/records" ? jsonReply({ error: { code: "x" } }, 403) : null
  );
  for (const [id, outcome] of outcomes(refused)) {
    assert.notEqual(outcome, "not-applicable", id);
  }
  const other = await run(reads(row, { ...row, id: "other" }));
  for (const [id, outcome] of outcomes(other)) {
    assert.notEqual(outcome, "not-applicable", id);
  }
});

// Tokens always expire (Core 2000, 2736): the rules about a token with NO expiration read the recorded token and
// introspection replies. Table, per rule (the right outcome is Not applicable, not pass: the duty is to omit
// `expires_in`/`exp` for a token that has none, and the sample issued only tokens that have one):
//   token reply carries expires_in                -> S10-token-security-9, 8.L2000b Not applicable
//   introspection carries exp                     -> S10-token-security-8 Not applicable
//   token reply lacks expires_in, exp omitted     -> S10-token-security-9, 8.L2000b measured (pass)
//   token reply lacks expires_in, exp present     -> S10-token-security-9 fail (the contradicting reply)
//   no decoded introspection of the token         -> S10-token-security-8 not decided, never Not applicable
const EXPIRY_CASE = "AS-35/token-family-continuous-token-finite-expiration";
const clockNow = Date.parse("2026-12-01T00:00:00Z");

async function expiryRun(
  shape: (families: { introspect: (token: string) => Promise<unknown> }) => Record<string, unknown>,
  dropExpiresIn = false
) {
  const testCase = TOKEN_LIFECYCLE_CASES.find(({ caseId }) => caseId === EXPIRY_CASE);
  assert.ok(testCase);
  const peer = await startClientFixture(undefined, undefined, undefined, undefined, { clock: () => clockNow });
  const realFetch = globalThis.fetch;
  if (dropExpiresIn) {
    globalThis.fetch = async (input, init) => {
      const response = await realFetch(input, init);
      const body = response.headers.get("content-type")?.includes("json")
        ? ((await response.clone().json()) as Record<string, unknown>)
        : undefined;
      if (!(body && "expires_in" in body)) {
        return response;
      }
      // biome-ignore lint/performance/noDelete: the reply must lack the member, not carry an undefined one.
      delete body.expires_in;
      return new Response(JSON.stringify(body), { status: response.status, headers: response.headers });
    };
  }
  try {
    const tokens = { ...peer.tokenLifecycle, ...shape(peer.tokenLifecycle) };
    const results = await runLegacyFamilyAssertions(testCase, { families: { tokens } as never });
    return (id: string) => results.find(({ caseId }) => caseId === `${EXPIRY_CASE}@${id}`)?.outcome;
  } finally {
    globalThis.fetch = realFetch;
    await peer.close();
  }
}

it("tokens that expire: the three rules about a token with no expiration are Not applicable", async () => {
  const at = await expiryRun(() => ({}));
  for (const id of ["S10-token-security-8", "S10-token-security-9", "8.L2000b"]) {
    assert.equal(at(id), "not-applicable", id);
  }
});

it("a token reply with no expires_in and no exp is the case the rules measure", async () => {
  const at = await expiryRun(
    ({ introspect }) => ({
      introspect: async (token: string) => {
        const { exp: _exp, ...rest } = (await introspect(token)) as Record<string, unknown>;
        return rest;
      },
    }),
    true
  );
  assert.equal(at("S10-token-security-9"), "pass");
  assert.equal(at("8.L2000b"), "pass");
});

it("a token reply with no expires_in whose introspection carries exp withdraws Not applicable and fails", async () => {
  const at = await expiryRun(() => ({}), true);
  assert.equal(at("S10-token-security-9"), "fail");
  assert.equal(at("8.L2000b"), "fail");
});

it("with no decoded introspection, S10-token-security-8 is never Not applicable", async () => {
  const at = await expiryRun(() => ({ introspect: async () => undefined }));
  assert.notEqual(at("S10-token-security-8"), "not-applicable");
});
