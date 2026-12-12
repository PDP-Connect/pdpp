// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Four oracle judgements that counted weak evidence as a pass or a fail:
//   - AS-16 declaration cases accepted any `accepted:false` (including a 503) as a refusal;
//   - AS-16 mismatch used a fixed URI that can equal the configured resource id;
//   - AS-12 selected-view support passed on any status < 400 (a 302 error redirect passed);
//   - RS-14 opacity counted a 429 or unrelated 401 as a refusal.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type {
  DeclarationOutcome,
  SeededStream,
  SourceDeclarationSubmission,
  TargetAdapter,
} from "../src/harness/adapter.ts";
import { makeContext, runCase } from "../src/harness/runner.ts";
import { DECLARATION_TRUST_CASES } from "../src/tests/declaration-trust.ts";
import { DECLARATION_VALIDITY_CASES } from "../src/tests/declaration-validity.ts";
import { legacyOutcomeName } from "./legacy-outcome-kit.ts";

const STREAM = { name: "items", fields: ["id", "title"] } as unknown as SeededStream;

function caseNamed<T extends { readonly caseId: string }>(cases: readonly T[], id: string): T {
  const found = cases.find((c) => c.caseId === id);
  assert.ok(found, `missing case ${id}`);
  return found;
}

const ACCEPTED: DeclarationOutcome = { accepted: true, status: 200, decisionSource: "in-process-fixture" };
const REFUSED: DeclarationOutcome = { accepted: false, status: 400, errorCode: "invalid_source_declaration" };
const UNAVAILABLE: DeclarationOutcome = { accepted: false, status: 503 };

function declarationAdapter(
  decide: (submission: SourceDeclarationSubmission, call: number) => DeclarationOutcome,
  providerNativeResourceId = "https://resource.example/pdpp"
): { adapter: TargetAdapter; submitted: SourceDeclarationSubmission[] } {
  const submitted: SourceDeclarationSubmission[] = [];
  const adapter = {
    baseUrl: "http://127.0.0.1:1",
    capabilities: {},
    providerNativeResourceId,
    submitDeclaration: (submission: SourceDeclarationSubmission) => {
      submitted.push(submission);
      return Promise.resolve(decide(submission, submitted.length));
    },
  } as unknown as TargetAdapter;
  return { adapter, submitted };
}

const trustCase = (id: string) => caseNamed(DECLARATION_TRUST_CASES, id);

describe("AS-16 declaration refusals need a structured refusal, not an infrastructure failure", () => {
  const mismatch = "AS-16/provider-native-source-id-mismatch-refused";
  it("a 503 for the wrong-source submit is not a refusal (trust)", async () => {
    const { adapter } = declarationAdapter((_s, call) => (call === 1 ? ACCEPTED : UNAVAILABLE));
    const result = await runCase(trustCase(mismatch), makeContext(adapter, [STREAM]));
    assert.equal(legacyOutcomeName(result.outcome), "not-verified");
  });
  it("a structured 400 for the wrong-source submit still passes (trust)", async () => {
    const { adapter } = declarationAdapter((_s, call) => (call === 1 ? ACCEPTED : REFUSED));
    const result = await runCase(trustCase(mismatch), makeContext(adapter, [STREAM]));
    assert.equal(legacyOutcomeName(result.outcome), "pass");
  });
  it("a 503 for an invalid declaration is not a refusal (validity)", async () => {
    const results = await Promise.all(
      DECLARATION_VALIDITY_CASES.map((conformanceCase) => {
        // The first submission is the positive control; every later one is a negative.
        const { adapter } = declarationAdapter((_s, call) => (call === 1 ? ACCEPTED : UNAVAILABLE));
        return runCase(conformanceCase, makeContext(adapter, [STREAM]));
      })
    );
    for (const result of results) {
      assert.notEqual(result.outcome, "pass", `${result.caseId} passed on a 503`);
    }
  });
});

it("allows an otherwise valid declaration to omit consent_time_field", async () => {
  const selected = caseNamed(DECLARATION_VALIDITY_CASES, "AS-16/consent-time-field-not-declared-in-schema-refused");
  for (const allowUntimed of [true, false]) {
    const { adapter, submitted } = declarationAdapter((submission, call) =>
      call === 1 || (allowUntimed && submission.declarationVersion.endsWith("-no-time-range")) ? ACCEPTED : REFUSED
    );
    const result = await runCase(selected, makeContext(adapter, [STREAM]));
    const untimed = submitted.find((s) => s.declarationVersion.endsWith("-no-time-range"));
    assert.ok(untimed, "the otherwise valid untimed declaration is actually offered");
    assert.equal(untimed.streams[0]?.consentTimeField, undefined);
    assert.equal(result.outcome, allowUntimed ? "pass" : "fail");
  }
});

describe("AS-16 mismatch URI is derived from the configured resource id", () => {
  it("never submits the configured resource id as the mismatching source.id", async () => {
    const configured = "https://not-the-accepted-resource.example/pdpp";
    const { adapter, submitted } = declarationAdapter(
      (submission) =>
        submission.source.id === configured && submission.declarationVersion.endsWith("mismatch") ? ACCEPTED : ACCEPTED,
      configured
    );
    await runCase(trustCase("AS-16/provider-native-source-id-mismatch-refused"), makeContext(adapter, [STREAM]));
    const negative = submitted.find((s) => s.declarationVersion.endsWith("mismatch"));
    assert.ok(negative, "the mismatch declaration was not submitted");
    assert.notEqual(negative.source.id, configured);
  });
  it("a correct AS that holds the fixed URI as its resource id is not reported nonconformant", async () => {
    const configured = "https://not-the-accepted-resource.example/pdpp";
    // A correct AS: accepts exactly the configured identifier and refuses any other.
    const { adapter } = declarationAdapter(
      (submission) => (submission.source.id === configured ? ACCEPTED : REFUSED),
      configured
    );
    const result = await runCase(
      trustCase("AS-16/provider-native-source-id-mismatch-refused"),
      makeContext(adapter, [STREAM])
    );
    assert.equal(legacyOutcomeName(result.outcome), "pass");
  });
});
