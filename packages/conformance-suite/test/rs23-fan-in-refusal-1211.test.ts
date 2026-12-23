// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// RS-23 fan-in single-record case (Core 2336): the duty is conditioned on a grant listing more than one handle. When
// no grant can, a refused two-instance selection plus an owner grant list that gained nothing shows the duty has no
// trigger. Anything weaker leaves the case Not run or undecided; a target that does issue fan-in still runs it.

import assert from "node:assert/strict";
import { it } from "node:test";
import type { FanInSelectionAttempt, OwnerGrantListing, TargetAdapter } from "../src/harness/adapter.ts";
import { makeContext, runCase } from "../src/harness/runner.ts";
import type { Evidence } from "../src/report/result.ts";
import { requirementRecord } from "../src/requirements/records/index.ts";
import { MULTI_INSTANCE_CASES } from "../src/tests/multi-instance.ts";

const CASE = "RS-23/single-record-needs-explicit-instance-for-fan-in";

const exchange = (method: string, url: string, status: number): Evidence => ({
  request: { method, url, headers: {} },
  response: { status, headers: {}, body: "" },
});
const listing = (ids: readonly string[], status = 200): OwnerGrantListing => ({
  evidence: exchange("GET", "http://target.invalid/grants", status),
  grantIds: ids,
});
const attempt = (over: Partial<FanInSelectionAttempt> = {}): FanInSelectionAttempt => ({
  grantsAfter: listing(["g1"]),
  grantsBefore: listing(["g1"]),
  instanceIds: ["h1", "h2"],
  refusal: exchange("GET", "http://target.invalid/authorize/s/review", 400),
  stream: "events",
  ...over,
});

async function run(adapterPart: Partial<TargetAdapter>) {
  const adapter = {
    baseUrl: "http://127.0.0.1:1",
    targetId: "fan-in-refusal",
    targetVersion: "1",
    roles: ["resource-server"],
    capabilities: {},
    issueMultiInstanceGrant: () => Promise.resolve(null),
    ...adapterPart,
  } as unknown as TargetAdapter;
  const conformanceCase = MULTI_INSTANCE_CASES.find((entry) => entry.caseId === CASE);
  assert.ok(conformanceCase);
  return runCase(conformanceCase, makeContext(adapter, []));
}

it("a refused two-handle selection with no new grant is not applicable under Core 2336, citing the exchanges", async () => {
  const result = await run({ fanInSelectionAttempt: () => Promise.resolve(attempt()) });
  assert.equal(result.outcome, "not-applicable", `${result.detail}`);
  const condition = (result as { applicability?: { condition: { coreLine: number } } }).applicability?.condition;
  assert.equal(condition?.coreLine, 2336);
  // The report takes a not-applicable verdict only when the condition is the record's own trigger, word for word.
  // The same case cites 8.13-3, whose trigger is the same sentence.
  for (const id of ["8.13-2", "8.13-3"]) {
    const { trigger } = requirementRecord(id);
    assert.ok(trigger.kind !== "unconditional");
    assert.deepEqual(condition, { coreLine: trigger.coreLine, condition: trigger.condition }, id);
  }
  assert.equal(result.evidence?.length, 3);
});

it("no hook, or a hook that cannot try, stays Not run", async () => {
  assert.equal((await run({})).outcome, "not-run");
  assert.equal((await run({ fanInSelectionAttempt: () => Promise.resolve(null) })).outcome, "not-run");
});

it("a grant that appeared after the refusal is undecided, not applicable", async () => {
  const result = await run({
    fanInSelectionAttempt: () => Promise.resolve(attempt({ grantsAfter: listing(["g1", "g2"]) })),
  });
  assert.equal(result.outcome, "inconclusive", `${result.detail}`);
});

it("an accepted selection needs the issued fan-in grant fixture, so it is Not run", async () => {
  const result = await run({
    fanInSelectionAttempt: () => Promise.resolve(attempt({ refusal: exchange("GET", "http://target.invalid/authorize/s/review", 200) })),
  });
  assert.equal(result.outcome, "not-run", `${result.detail}`);
});

it("an unreadable grant list or a 5xx answer is undecided", async () => {
  for (const over of [
    { grantsAfter: listing(["g1"], 401) },
    { refusal: exchange("GET", "http://target.invalid/authorize/s/review", 503) },
  ]) {
    const result = await run({ fanInSelectionAttempt: () => Promise.resolve(attempt(over)) });
    assert.equal(result.outcome, "inconclusive", JSON.stringify(over));
  }
});

it("a selection that lists fewer than two distinct handles is Not run", async () => {
  const result = await run({ fanInSelectionAttempt: () => Promise.resolve(attempt({ instanceIds: ["h1", "h1"] })) });
  assert.equal(result.outcome, "not-run", `${result.detail}`);
});
