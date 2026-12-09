// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

/** biome-ignore-all lint/suspicious/useAwait: The scripted fixture implements async fixture contracts. */

// The four declaration-dependent AS-2 refusals in a target that does not establish public source capabilities: the
// product's own answer in owner review decides. A label about where the target validates earns nothing.

import assert from "node:assert/strict";
import { it } from "node:test";
import type { SelectionOutcome, TargetAdapter } from "../src/harness/adapter.ts";
import { makeContext, runCase } from "../src/harness/runner.ts";
import type {
  OwnerSelection,
  OwnerSelectionResult,
  SelectionDecision,
  SelectionFixture,
} from "../src/harness/selection-fixture.ts";
import { SELECTION_FIXTURE as FIXTURE } from "../src/harness/selection-fixture.ts";
import { SelfTestAdapter } from "../src/targets/self-test-adapter.ts";
import { SELECTION_VALIDATION_CASES } from "../src/tests/selection-validation.ts";
import { legacyDetail } from "./legacy-outcome-kit.ts";

const PAR: SelectionOutcome = { status: 201, body: { request_uri: "urn:synthetic:review" } };
const REFUSED = (errorCode: string): SelectionOutcome => ({ status: 400, errorCode });
const GRANTED: SelectionDecision = {
  outcome: { status: 200 },
  issuance: [{ phase: "approved", grant: { grant_id: "grant-1" } }],
};
const DENIED: SelectionDecision = { outcome: { status: 400, errorCode: "access_denied" } };

const CASES = [
  "AS-2/undeclared-stream-refused",
  "AS-2/undeclared-field-refused",
  "AS-2/unrecognized-preset-refused",
  "AS-2/nonexistent-field-refused",
] as const;

interface Detail {
  readonly streams?: readonly { readonly name: string; readonly fields: readonly string[] }[];
}
type Behaviour =
  | { readonly entry: SelectionOutcome }
  | { readonly review: SelectionDecision | null }
  | { readonly noChoose: true };

/** A request is the control when it is the ordinary one (one stream, only the floor field, no preset). */
const isControl = (detail: Detail & { selection_preset?: unknown }) =>
  detail.selection_preset === undefined &&
  detail.streams?.length === 1 &&
  detail.streams[0]?.name === FIXTURE.stream &&
  detail.streams[0]?.fields.length === 1;

function stub(control: Behaviour, test: Behaviour): SelectionFixture {
  return {
    clientId: "client",
    instanceId: "instance",
    submit: async (details: readonly unknown[]) => {
      const how = isControl(details[0] as Detail) ? control : test;
      if ("entry" in how) {
        return { outcome: how.entry };
      }
      if ("noChoose" in how) {
        return { outcome: PAR };
      }
      return {
        outcome: PAR,
        choose: async (_choice: OwnerSelection): Promise<OwnerSelectionResult | null> =>
          ({ review: { approve: async () => how.review } }) as unknown as OwnerSelectionResult,
      };
    },
  } as unknown as SelectionFixture;
}

async function run(caseId: string, fixture: SelectionFixture | null, label?: { source: string }) {
  const found = SELECTION_VALIDATION_CASES.find((candidate) => candidate.caseId === caseId);
  assert.ok(found, caseId);
  const adapter: TargetAdapter = new SelfTestAdapter();
  Object.assign(adapter, { selectionCapabilitiesArePublic: undefined, selectionCapabilitiesArePrivate: label });
  adapter.selectionFixture = async () => fixture;
  return runCase(found, makeContext(adapter, []));
}

const reaches = { review: DENIED } as const;

for (const caseId of CASES) {
  it(`${caseId}: a public refusal as invalid_authorization_details passes`, async () => {
    const result = await run(caseId, stub(reaches, { entry: REFUSED("invalid_authorization_details") }));
    assert.equal(result.outcome, "pass", legacyDetail(result));
  });

  it(`${caseId}: refused in review before any grant passes`, async () => {
    const results = await Promise.all(
      [DENIED, { outcome: { status: 400, errorCode: "invalid_authorization_details" } }].map((refusal) =>
        run(caseId, stub(reaches, { review: refusal }))
      )
    );
    for (const result of results) {
      assert.equal(result.outcome, "pass", legacyDetail(result));
    }
  });

  it(`${caseId}: access_denied at entry is not the public error and fails`, async () => {
    const result = await run(caseId, stub(reaches, { entry: REFUSED("access_denied") }));
    assert.equal(result.outcome, "fail", legacyDetail(result));
  });

  it(`${caseId}: a grant issued fails, even with an adapter label that says private`, async () => {
    const result = await run(caseId, stub(reaches, { review: GRANTED }), { source: "adapter label" });
    assert.equal(result.outcome, "fail", legacyDetail(result));
  });

  it(`${caseId}: review unreachable is Not run`, async () => {
    const results = await Promise.all(
      [null, stub({ noChoose: true }, { noChoose: true }), stub({ entry: REFUSED("x") }, reaches)].map((fixture) =>
        run(caseId, fixture)
      )
    );
    for (const result of results) {
      assert.equal(result.outcome, "not-run", legacyDetail(result));
    }
  });

  it(`${caseId}: the adapter label alone no longer yields Not applicable`, async () => {
    const result = await run(caseId, null, { source: "adapter label" });
    assert.notEqual(result.outcome, "not-applicable");
    assert.equal(result.outcome, "not-run", legacyDetail(result));
  });
}
