// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

/** biome-ignore-all lint/suspicious/useAwait: The scripted adapter implements async adapter contracts. */

// A selection control counts as accepted only on a 2xx decision without an error code, and each refusal
// is attributed to the one defect the case names.

import assert from "node:assert/strict";
import { it } from "node:test";
import type { SeededStream, SelectionOutcome, SelectionRequest, TargetAdapter } from "../src/harness/adapter.ts";
import { makeContext, runCase } from "../src/harness/runner.ts";
import type { SelectionFixture } from "../src/harness/selection-fixture.ts";
import { SelfTestAdapter } from "../src/targets/self-test-adapter.ts";
import { SELECTION_VALIDATION_CASES } from "../src/tests/selection-validation.ts";
import { legacyDetail, legacyOutcomeName } from "./legacy-outcome-kit.ts";

const INVALID: SelectionOutcome = { status: 400, errorCode: "invalid_authorization_details" };
const ACCEPTED: SelectionOutcome = { status: 201, body: { session_id: "synthetic-review" } };
const REDIRECT_WITH_ERROR: SelectionOutcome = { status: 302, errorCode: "invalid_authorization_details" };

const base = { fields: ["id", "title"], primaryKey: ["id"], recordCount: 1, semantics: "append_only" } as const;
const plain: SeededStream = { ...base, name: "plain" };
const required: SeededStream = { ...base, name: "required", expectedOwnerMetadata: { schemaRequired: ["id"] } };
const capable: SeededStream = {
  ...base,
  name: "capable",
  consentTimeField: "title",
  consentTimeFieldFormat: "date-time",
};
const incapable: SeededStream = { ...base, name: "incapable" };

function scripted(respond: (request: SelectionRequest, index: number) => SelectionOutcome) {
  const requests: SelectionRequest[] = [];
  const adapter: TargetAdapter = new SelfTestAdapter();
  Object.assign(adapter, { selectionCapabilitiesArePublic: true, selectionPresetForControl: "preset" });
  adapter.submitSelection = async (request) => {
    requests.push(request);
    return respond(request, requests.length - 1);
  };
  return { adapter, requests };
}

async function run(caseId: string, streams: readonly SeededStream[], adapter: TargetAdapter) {
  const testCase = SELECTION_VALIDATION_CASES.find((candidate) => candidate.caseId === caseId);
  assert.ok(testCase, caseId);
  return runCase(testCase, makeContext(adapter, streams));
}

it("a positive control that answers 302 with an error code is not an accepted selection", async () => {
  const { adapter } = scripted((_request, index) => (index === 0 ? REDIRECT_WITH_ERROR : INVALID));
  const result = await run("AS-2/undeclared-stream-refused", [plain], adapter);
  assert.equal(legacyOutcomeName(result.outcome), "not-verified", legacyDetail(result));
});

it("a positive control that answers 200 with an error code is not an accepted selection", async () => {
  const { adapter } = scripted((_request, index) =>
    index === 0 ? { status: 200, errorCode: "server_error" } : INVALID
  );
  const result = await run("AS-2/undeclared-stream-refused", [plain], adapter);
  assert.equal(legacyOutcomeName(result.outcome), "not-verified", legacyDetail(result));
});

it("a PAR positive control needs a review handle before its negative case can pass", async () => {
  const { adapter } = scripted((_request, index) => (index === 0 ? { status: 201, body: {} } : INVALID));
  const result = await run("AS-2/undeclared-stream-refused", [plain], adapter);
  assert.equal(legacyOutcomeName(result.outcome), "not-verified", legacyDetail(result));
});

it("a negative selection redirected with an error code remains not-verified", async () => {
  const { adapter } = scripted((_request, index) => [ACCEPTED, REDIRECT_WITH_ERROR][index] ?? INVALID);
  const result = await run("AS-2/undeclared-stream-refused", [plain], adapter);
  assert.equal(legacyOutcomeName(result.outcome), "not-verified", legacyDetail(result));
});

it("an invalid selection answered with a decoded 200 live handle fails", async () => {
  const { adapter } = scripted((_request, index) =>
    index < 2 ? ACCEPTED : { status: 200, body: { request_uri: "urn:fake:live" } }
  );
  const result = await run("AS-6/unregistered-purpose-not-rejected", [plain], adapter);
  assert.equal(legacyOutcomeName(result.outcome), "fail", legacyDetail(result));
});

it("a redirect without a decision is not reported as acceptance", async () => {
  const { adapter } = scripted((_request, index) => [ACCEPTED, { status: 302 }][index] ?? INVALID);
  const result = await run("AS-2/undeclared-stream-refused", [plain], adapter);
  assert.equal(legacyOutcomeName(result.outcome), "not-verified", legacyDetail(result));
});

it("a declared-field control with status 0 is not accepted", async () => {
  const { adapter } = scripted(() => ({ status: 0 }));
  const result = await run("AS-2/declared-field-accepted", [plain], adapter);
  assert.notEqual(result.outcome, "pass", legacyDetail(result));
});

it("a declared-field control refused by redirect with an error code is not-verified", async () => {
  const { adapter } = scripted(() => REDIRECT_WITH_ERROR);
  const result = await run("AS-2/declared-field-accepted", [plain], adapter);
  assert.equal(legacyOutcomeName(result.outcome), "not-verified", legacyDetail(result));
});

it("an unregistered-purpose request answered 302 with an error code is not read as accepted", async () => {
  const { adapter } = scripted((_request, index) => [ACCEPTED, REDIRECT_WITH_ERROR, INVALID][index] ?? ACCEPTED);
  const result = await run("AS-6/unregistered-purpose-not-rejected", [plain], adapter);
  assert.equal(legacyOutcomeName(result.outcome), "not-verified", legacyDetail(result));
});

it("a time_range control with status 0 is not accepted", async () => {
  const { adapter } = scripted((request) =>
    request.timeRange && request.streams?.[0]?.name === "capable" ? { status: 0 } : INVALID
  );
  const result = await run("AS-2/time-range-without-consent-time-field-refused", [capable, incapable], adapter);
  assert.equal(legacyOutcomeName(result.outcome), "not-verified", legacyDetail(result));
});

it("a cursor-only ordinary control that redirects is not accepted", async () => {
  const cursorOnly: SeededStream = { ...base, name: "cursor", cursorField: "title" };
  const { adapter } = scripted((_request, index) => [{ status: 302 }, ACCEPTED, INVALID][index] ?? INVALID);
  const result = await run(
    "AS-2/time-range-refused-where-only-a-cursor-field-is-declared",
    [cursorOnly, capable],
    adapter
  );
  assert.equal(legacyOutcomeName(result.outcome), "not-verified", legacyDetail(result));
});

// A server that refuses a selection only because it omits the stream's required field, and accepts the
// bogus or dotted field when that required field is present.
function acceptsBogusFieldsButNeedsRequired(request: SelectionRequest): SelectionOutcome {
  const fields = request.streams?.[0]?.fields ?? [];
  if (fields.includes("*") || fields.includes("id")) {
    return ACCEPTED;
  }
  return INVALID;
}

for (const caseId of ["AS-2/nonexistent-field-refused", "AS-2/dotted-nested-field-refused"]) {
  it(`${caseId} names the required field so only the bogus field can be the reason for refusal`, async () => {
    const { adapter, requests } = scripted(acceptsBogusFieldsButNeedsRequired);
    const result = await run(caseId, [required], adapter);
    assert.equal(legacyOutcomeName(result.outcome), "fail", legacyDetail(result));
    assert.ok(requests.at(-1)?.streams?.[0]?.fields?.includes("id"));
  });
}

it("time_range refusal on the incapable stream is not attributed when its ordinary selection is also refused", async () => {
  const { adapter } = scripted((request) => (request.streams?.[0]?.name === "incapable" ? INVALID : ACCEPTED));
  const result = await run("AS-2/time-range-without-consent-time-field-refused", [capable, incapable], adapter);
  assert.equal(legacyOutcomeName(result.outcome), "not-verified", legacyDetail(result));
});

it("time_range refusal passes when the incapable stream accepts an ordinary selection", async () => {
  const { adapter } = scripted((request) =>
    request.timeRange && request.streams?.[0]?.name === "incapable" ? INVALID : ACCEPTED
  );
  const result = await run("AS-2/time-range-without-consent-time-field-refused", [capable, incapable], adapter);
  assert.equal(legacyOutcomeName(result.outcome), "pass", legacyDetail(result));
});

it("a non-decision on a sibling validation leg remains not-verified", async () => {
  const { adapter } = scripted((_request, index) => [ACCEPTED, { status: 429 }][index] ?? INVALID);
  const result = await run("AS-2/undeclared-field-refused", [plain], adapter);
  assert.equal(legacyOutcomeName(result.outcome), "not-verified", legacyDetail(result));
});

it("withholds a declared-field verdict when support for explicit field selection is unobserved", async () => {
  const { adapter } = scripted(() => INVALID);
  const result = await run("AS-2/declared-field-accepted", [plain], adapter);
  assert.equal(legacyOutcomeName(result.outcome), "not-verified", legacyDetail(result));
});

it("a declared-field refusal fails when explicit field support is independently established", async () => {
  const { adapter } = scripted(() => INVALID);
  const result = await run(
    "AS-2/declared-field-accepted",
    [{ ...plain, expectedExplicitFieldSelection: true }],
    adapter
  );
  assert.equal(legacyOutcomeName(result.outcome), "fail", legacyDetail(result));
});

for (const caseId of [
  "AS-2/time-range-without-consent-time-field-refused",
  "AS-2/time-range-refused-where-only-a-cursor-field-is-declared",
  "AS-2/declared-field-accepted",
]) {
  it(`a private-checks declaration does not make ${caseId} not applicable`, async () => {
    const adapter: TargetAdapter = new SelfTestAdapter();
    Object.assign(adapter, { selectionCapabilitiesArePrivate: { source: "free-form worksheet text" } });
    adapter.submitSelection = async () => INVALID;
    const result = await run(caseId, [plain, capable, incapable], adapter);
    assert.notEqual(legacyOutcomeName(result.outcome), "not-applicable", legacyDetail(result));
    assert.notEqual(legacyOutcomeName(result.outcome), "pass", legacyDetail(result));
  });
}

it("a private-checks declaration makes the dotted-nested-field case not applicable, and its absence leaves a fault failing", async () => {
  const privateAdapter: TargetAdapter = new SelfTestAdapter();
  Object.assign(privateAdapter, { selectionCapabilitiesArePublic: false, selectionCapabilitiesArePrivate: { source: "free-form worksheet text" } });
  privateAdapter.submitSelection = async () => ACCEPTED;
  const result = await run("AS-2/dotted-nested-field-refused", [required], privateAdapter);
  assert.equal(legacyOutcomeName(result.outcome), "not-applicable", legacyDetail(result));
  const { adapter } = scripted(acceptsBogusFieldsButNeedsRequired);
  const faulty = await run("AS-2/dotted-nested-field-refused", [required], adapter);
  assert.equal(legacyOutcomeName(faulty.outcome), "fail", legacyDetail(faulty));
});

// Core 1200 requires the rejection but not its stage: a request staged into review is judged by the review's answer.
const TIME_RANGE_CASE = "AS-2/time-range-without-consent-time-field-refused";
const stagedThenAnswered = (answer: SelectionOutcome | "approved-with-grant") =>
  ({
    submit: async () => ({
      outcome: ACCEPTED,
      choose: async () => ({
        review: {
          shown: {},
          approve: async () => ({
            outcome:
              answer === "approved-with-grant"
                ? { status: 200, body: { authorization_details: [{ type: "data_access" }] } }
                : answer,
          }),
        },
      }),
    }),
  }) as unknown as SelectionFixture;
const acceptingAdapter = () =>
  scripted((request) => (request.timeRange && request.streams?.[0]?.name === "incapable" ? ACCEPTED : ACCEPTED));

it("a staged time_range request that the owner's review refuses passes", async () => {
  const { adapter } = acceptingAdapter();
  adapter.selectionFixture = async () => stagedThenAnswered(INVALID);
  const result = await run(TIME_RANGE_CASE, [capable, incapable], adapter);
  assert.equal(legacyOutcomeName(result.outcome), "pass", legacyDetail(result));
});

it("a staged time_range request that the owner's review approves into a grant fails", async () => {
  const { adapter } = acceptingAdapter();
  adapter.selectionFixture = async () => stagedThenAnswered("approved-with-grant");
  const result = await run(TIME_RANGE_CASE, [capable, incapable], adapter);
  assert.equal(legacyOutcomeName(result.outcome), "fail", legacyDetail(result));
});

it("a staged time_range request with no fixture to drive the review is not decided", async () => {
  const { adapter } = acceptingAdapter();
  const result = await run(TIME_RANGE_CASE, [capable, incapable], adapter);
  assert.equal(legacyOutcomeName(result.outcome), "not-verified", legacyDetail(result));
});
