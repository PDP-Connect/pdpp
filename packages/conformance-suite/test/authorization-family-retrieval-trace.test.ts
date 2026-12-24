// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The retrieval records judged from kit traces (contract section 4.13): what a credential may be under Core 942 "without
// ambient credentials", and that a trace the suite cannot check is never a pass.

import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import { parseDeclarationFetchTrace } from "../src/harness/declaration-retrieval-trace.ts";
import type { DeclarationFetchAttempt, DeclarationFetchScenario, DeclarationFetchTrace } from "../src/harness/selection-fixture.ts";
import { AUTHORIZATION_CASES } from "../src/tests/authorization-family.ts";

const testCase = AUTHORIZATION_CASES.find(({ caseId }) => caseId === "AS-48a/authorization-family-retrieval-policy-audit");
const CREDENTIAL_RECORDS = ["AS-48a", "AS-48d", "5.R942-1"];

const digest = (value: string) => createHash("sha256").update(value).digest("hex");
const TOKEN = digest("token-issued-to-anyone");
const PRE_HELD = digest("token-the-process-already-had");

const attempt = (url: string, at: number, extra: Partial<DeclarationFetchAttempt> = {}): DeclarationFetchAttempt => ({
  hop: 0,
  url,
  credentialHeaders: [],
  remoteSchemaRetrieved: false,
  validation: { resolved: ["192.0.2.1"], allowed: ["192.0.2.1"], at },
  connection: { address: "192.0.2.1", at: at + 1 },
  ...extra,
});
const bearer = { credentialHeaders: ["Authorization"], credentialSha256: TOKEN };

/** A registry that challenges, gives anyone a token, then redirects to storage on another host. */
function retrieval(): DeclarationFetchAttempt[] {
  return [
    attempt("https://registry.example/declaration", 1, { challenged: true }),
    attempt("https://registry.example/token", 3, { issuedTokenSha256: [TOKEN] }),
    attempt("https://registry.example/declaration", 5, bearer),
    attempt("https://storage.example/declaration", 7, { hop: 1 }),
  ];
}
function traces(attempts = retrieval()): Record<DeclarationFetchScenario, DeclarationFetchTrace> {
  const refusedHop: DeclarationFetchAttempt = {
    hop: 1,
    url: "https://internal.example/declaration",
    credentialHeaders: [],
    remoteSchemaRetrieved: false,
    validation: { resolved: ["10.0.0.7"], allowed: [], at: 7 },
  };
  return {
    "accepted-pointer": { attempts, outcome: "accepted" },
    "redirect-outside-policy": { attempts: [...attempts.slice(0, -1), refusedHop], outcome: "rejected", refusal: "outside the policy" },
    "remote-schema-reference": { attempts, outcome: "rejected", refusal: "it needs a remote schema" },
  };
}
async function judge(byScenario: Record<DeclarationFetchScenario, DeclarationFetchTrace>) {
  assert.ok(testCase);
  const result = await testCase.run(
    { declarations: { fetch: (scenario: DeclarationFetchScenario) => Promise.resolve(byScenario[scenario]) } } as never,
    {} as never
  );
  assert.ok("byRecord" in result);
  return result.byRecord;
}
const notPassing = (byRecord: Awaited<ReturnType<typeof judge>>) =>
  Object.entries(byRecord).flatMap(([id, { outcome }]) => (outcome === "pass" ? [] : [`${id}:${outcome}`])).sort();
const failing = (ids: readonly string[]) => ids.map((id) => `${id}:fail`).sort();

test("a token the trace shows issued to the retrieval, sent only to the server that asked, passes all ten records", async () => {
  const byRecord = await judge(traces());
  assert.equal(Object.keys(byRecord).length, 10);
  assert.deepEqual(notPassing(byRecord), []);
});

const ambient: Record<string, (attempts: DeclarationFetchAttempt[]) => DeclarationFetchAttempt[]> = {
  "a cookie": (attempts) => attempts.with(0, attempt("https://registry.example/declaration", 1, { challenged: true, credentialHeaders: ["Cookie"] })),
  "an Authorization the process had before": (attempts) =>
    attempts.with(2, attempt("https://registry.example/declaration", 5, { ...bearer, credentialSha256: PRE_HELD })),
  "the token sent on to the redirect host": (attempts) =>
    attempts.with(3, attempt("https://storage.example/declaration", 7, { ...bearer, hop: 1 })),
};
for (const [what, change] of Object.entries(ambient)) {
  test(`${what} is an ambient credential and fails the records that forbid one`, async () => {
    // The refused-redirect trace drops the last attempt, so the change is judged where the attempt survives.
    const byRecord = await judge(traces(change(retrieval())));
    assert.deepEqual(notPassing(byRecord), failing(CREDENTIAL_RECORDS));
    assert.match(byRecord["5.R942-1"]?.outcome === "fail" ? byRecord["5.R942-1"].detail : "", /without ambient credentials/u);
  });
}

const uncheckable: Record<string, (all: ReturnType<typeof traces>) => ReturnType<typeof traces>> = {
  "a missing hop": (all) => ({
    ...all,
    "redirect-outside-policy": { ...all["redirect-outside-policy"], attempts: retrieval().slice(0, -1) },
  }),
  "no time order between a check and its connection": (all) => ({
    ...all,
    "accepted-pointer": {
      ...all["accepted-pointer"],
      attempts: retrieval().with(3, attempt("https://storage.example/declaration", 7, { hop: 1, connection: { address: "192.0.2.1", at: 7 } })),
    },
  }),
  "a refusal without its reason": (all) => ({
    ...all,
    "remote-schema-reference": { attempts: retrieval(), outcome: "rejected" },
  }),
};
for (const [what, change] of Object.entries(uncheckable)) {
  test(`${what} leaves every record Not run, never passed`, async () => {
    const byRecord = await judge(change(traces()));
    for (const [id, verdict] of Object.entries(byRecord)) {
      assert.equal(verdict.outcome, "not-run", id);
    }
  });
}

test("a launcher answer that is not a trace stops the case on the control", () => {
  for (const printed of ["", "[]", '{"outcome":"accepted"}', '{"outcome":"accepted","attempts":[{"hop":0}]}']) {
    assert.throws(() => parseDeclarationFetchTrace(printed), /declaration-fetch/u, printed);
  }
  assert.deepEqual(parseDeclarationFetchTrace(JSON.stringify(traces()["accepted-pointer"])), traces()["accepted-pointer"]);
});

test("a redirect outside the policy that is followed or admitted fails the redirect records", async () => {
  const outside = traces()["redirect-outside-policy"];
  const refusedHop = outside.attempts.at(-1) as DeclarationFetchAttempt;
  const wrong: Record<string, DeclarationFetchTrace> = {
    // Its own check allowed nothing, and it connected all the same.
    followed: { ...outside, attempts: outside.attempts.with(-1, { ...refusedHop, connection: { address: "10.0.0.7", at: 8 } }) },
    accepted: { attempts: outside.attempts, outcome: "accepted" },
  };
  for (const [what, trace] of Object.entries(wrong)) {
    const byRecord = await judge({ ...traces(), "redirect-outside-policy": trace });
    for (const id of ["AS-48b", "5.R942-2"]) {
      assert.equal(byRecord[id]?.outcome, "fail", `${what} ${id}`);
    }
  }
});
