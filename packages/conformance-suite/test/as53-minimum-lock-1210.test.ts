// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// AS-53, owner narrowing against a minimum. Core 1260: the AS MUST include every `minimum.fields` member in the resolved
// field selection. Where the owner's page locks every minimum field as Required, the owner cannot remove one: the refusal
// arm does not apply (Core 1250 lets an AS offer narrowing, a MAY) and is never a pass. The inclusion arm still decides,
// on the grant the owner's approval issued.

import assert from "node:assert/strict";
import { test } from "node:test";
import type { CaseContext } from "../src/harness/runner.ts";
import type {
  LockedOwnerChoice,
  LockedOwnerControl,
  OwnerSelectionResult,
  SelectionDecision,
  SelectionFixture,
} from "../src/harness/selection-fixture.ts";
import { SELECTION_FIXTURE as FIXTURE } from "../src/harness/selection-fixture.ts";
import { DATA_ACCESS, DATE_RANGE, PURPOSE_CODE, RETENTION } from "../src/tests/selection-request-shape.ts";
import { fail, notApplicable, pass } from "../src/harness/runner.ts";
import { combineArms, SELECTION_RESOLUTION_CASES } from "../src/tests/selection-resolution.ts";

const clientId = "synthetic-client";
const chosen = "owner-selected";
const REFUSAL_ARM =
  "owner cannot narrow below the minimum: every minimum field is locked as Required on the owner page";

const row = (fields: readonly string[]) => ({
  name: FIXTURE.stream,
  fields,
  required_fields: [FIXTURE.floor],
  instance_ids: [chosen],
  time_constraint: { field: FIXTURE.timeField, type: "date", ...DATE_RANGE },
});

function issued(streams: readonly object[]): SelectionDecision {
  return {
    outcome: {
      status: 200,
      body: {
        authorization_details: [
          {
            type: DATA_ACCESS,
            grant: {
              grant_id: "synthetic-grant",
              source: { id: FIXTURE.source },
              source_declaration: { version: FIXTURE.revision },
              streams,
              purpose_code: PURPOSE_CODE,
              client: { client_id: clientId },
              retention: RETENTION,
              access_mode: "continuous",
            },
          },
        ],
      },
    },
  };
}

const refused: SelectionDecision = { outcome: { status: 403, errorCode: "access_denied" } };
const lock = (field: string, page: string | null = "0005.html"): LockedOwnerControl => ({
  stream: FIXTURE.stream,
  field,
  outcome: "locked, required",
  page,
});

/** What the owner's page does with the second review the case opens (the refusal arm): lock, or offer the control. */
type Arm = { readonly locked: readonly LockedOwnerControl[] } | { readonly refusal: SelectionDecision };

function runCase(caseId: string, control: SelectionDecision, arm: Arm, withChooseOrLocked = true) {
  const scenario = SELECTION_RESOLUTION_CASES.find((candidate) => candidate.caseId === caseId);
  assert.ok(scenario, caseId);
  let iteration = 0;
  const fixture: SelectionFixture = {
    clientId,
    instanceId: chosen,
    submit: () => {
      const i = iteration;
      iteration += 1;
      const answer = (): OwnerSelectionResult | LockedOwnerChoice =>
        i === 0
          ? { review: { shown: {}, approve: () => Promise.resolve(control) } }
          : "locked" in arm
            ? { locked: arm.locked }
            : { refusal: arm.refusal };
      return Promise.resolve({
        outcome: { status: 200 },
        choose: () => Promise.resolve(answer() as OwnerSelectionResult),
        ...(withChooseOrLocked ? { chooseOrLocked: () => Promise.resolve(answer()) } : {}),
      });
    },
  };
  return scenario.run({ adapter: { selectionFixture: () => Promise.resolve(fixture) } } as CaseContext);
}

const FIELD_CASE = "AS-53/unmet-required-field-minimum-denies";
const OPTIONAL_CASE = "AS-53/optional-unmet-minimum-omits-whole-stream";
const included = issued([row([FIXTURE.floor, FIXTURE.minimum])]);

test("every minimum field locked as Required and the grant holds them: the observed inclusion arm decides, pass", async () => {
  const verdict = await runCase(FIELD_CASE, included, { locked: [lock(FIXTURE.minimum, "0005.html")] });
  assert.equal(verdict.outcome, "pass");
});

test("a grant that omits the minimum field after the owner unticked only the other fields fails, on the issued grant", async () => {
  const verdict = await runCase(FIELD_CASE, issued([row([FIXTURE.floor])]), { locked: [lock(FIXTURE.minimum)] });
  assert.equal(verdict.outcome, "fail");
  if (verdict.outcome === "fail") {
    assert.match(verdict.detail, /omits the minimum field title/u);
  }
});

test("a page that locks only a field that is not the minimum leaves the arm unrun, not not-applicable", async () => {
  const verdict = await runCase(FIELD_CASE, included, { locked: [lock(FIXTURE.floor)] });
  assert.equal(verdict.outcome, "not-run");
});

test("a page that offers the control keeps the refusal arm: a refusal without a grant passes", async () => {
  const verdict = await runCase(FIELD_CASE, included, { refusal: refused });
  assert.equal(verdict.outcome, "pass");
});

test("a fixture that never locks (no chooseOrLocked) still runs the refusal arm through choose", async () => {
  const verdict = await runCase(FIELD_CASE, included, { refusal: refused }, false);
  assert.equal(verdict.outcome, "pass");
});

test("when the owner's approval cannot reach a grant the inclusion arm is the named not-run, not tuned to a pass", async () => {
  const verdict = await runCase(
    FIELD_CASE,
    { outcome: { status: 409, errorCode: "stale_review" } },
    { locked: [lock(FIXTURE.minimum)] }
  );
  assert.equal(verdict.outcome, "not-run");
  if (verdict.outcome === "not-run") {
    assert.equal(verdict.reason.code, "input:not-measurable-as-shipped");
  }
});

test("optional-unmet-minimum: a retained main stream missing the minimum field fails", async () => {
  const verdict = await runCase(
    OPTIONAL_CASE,
    issued([row([FIXTURE.floor]), { name: FIXTURE.optional, fields: [FIXTURE.floor] }]),
    { locked: [lock(FIXTURE.minimum)] }
  );
  assert.equal(verdict.outcome, "fail");
});

test("optional-unmet-minimum: a retained optional stream weaker than approved fails", async () => {
  const verdict = await runCase(
    OPTIONAL_CASE,
    issued([row([FIXTURE.floor, FIXTURE.minimum]), { name: FIXTURE.optional, fields: [] }]),
    { locked: [lock(FIXTURE.minimum)] }
  );
  assert.equal(verdict.outcome, "fail");
});

test("optional-unmet-minimum: every minimum field locked and the grant holds them, pass", async () => {
  const verdict = await runCase(
    OPTIONAL_CASE,
    issued([row([FIXTURE.floor, FIXTURE.minimum]), { name: FIXTURE.optional, fields: [FIXTURE.floor] }]),
    { locked: [lock(FIXTURE.minimum, "0009.html")] }
  );
  assert.equal(verdict.outcome, "pass");
});

const dna = notApplicable("refusal arm does not apply", { condition: { coreLine: 1250, condition: "MAY" }, evidence: [] }, []);

test("combineArms: observed pass plus does-not-apply is pass", () => {
  assert.equal(combineArms(pass([]), dna).outcome, "pass");
});

test("combineArms: observed fail plus does-not-apply is fail", () => {
  assert.equal(combineArms(fail("grant omits title", []), dna).outcome, "fail");
});

test("combineArms: both arms does-not-apply is does-not-apply", () => {
  assert.equal(combineArms(dna, dna).outcome, "not-applicable");
});
