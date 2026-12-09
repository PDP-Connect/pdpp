// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// RS-27 provider-action cases against a provider whose every stamp reply and journal entry a test
// writes: a disclosure or a duplicate effect the case observed must fail even when the fault boundary
// it was probing was not reached, and a receipt must not carry the private note.

import assert from "node:assert/strict";
import { it } from "node:test";
import type {
  OpenProviderAction,
  ProviderActionFixture,
  StampEvent,
  StampResult,
} from "../src/harness/provider-action.ts";
import { makeContext, runCase } from "../src/harness/runner.ts";
import { SelfTestAdapter } from "../src/targets/self-test-adapter.ts";
import { PROVIDER_ACTION_CASES } from "../src/tests/provider-action.ts";
import { legacyDetail, legacyOutcomeName } from "./legacy-outcome-kit.ts";

const ROW = { title: "Notebook", privateNote: "Unpublished manuscript" };
const DENIED = { status: "denied" };

/** What one stamp does: the events it journals and the body it returns. */
type Stamp = (result: StampResult, count: number) => { events: StampEvent[]; body: unknown };

const provider =
  (stamp: Stamp): OpenProviderAction =>
  (rights) => {
    const journal: StampEvent[] = [];
    let count = 0;
    const fixture: ProviderActionFixture = {
      row: ROW,
      permissions: rights,
      journal: () => Promise.resolve([...journal]),
      readProvider: () => Promise.resolve({ ...ROW }),
      readData: () => Promise.resolve(rights.data ? { title: ROW.title } : DENIED),
      readWithReceipt: () => Promise.resolve(DENIED),
      stamp: (result) => {
        count += 1;
        const done = rights.action ? stamp(result, count) : { events: [], body: DENIED };
        journal.push(...done.events);
        return Promise.resolve(done.body);
      },
    };
    return Promise.resolve(fixture);
  };

const append = (operationId: string): StampEvent => ({ kind: "append", operationId });
const run = (caseId: string, open: OpenProviderAction) => {
  const testCase = PROVIDER_ACTION_CASES.find((entry) => entry.caseId === caseId);
  assert.ok(testCase, caseId);
  return runCase(testCase, makeContext(Object.assign(new SelfTestAdapter(), { openProviderAction: open }), []));
};

const ORDER = "RS-27/disclosure-failure-order";
const RECEIPT = "RS-27/action-only-receipt";

/** A provider that behaves except for the post-effect stamp. */
const withPostEffect =
  (postEffect: Stamp): Stamp =>
  (result, count) => {
    if (result === "post-effect-failure") {
      return postEffect(result, count);
    }
    const id = `op-${count}`;
    return {
      events: result === "private-note" ? [{ kind: "redacted" }, append(id)] : [append(id)],
      body: { status: "stamped", operation_id: id },
    };
  };

for (const [label, postEffect] of [
  [
    "a body with the private note and no recorded failure",
    () => ({ events: [append("late")], body: { status: "unavailable", diagnostics: ROW } }),
  ],
  [
    "a duplicated effect with a disclosing body",
    () => ({
      events: [append("one"), { kind: "post-effect-failure" }, append("two")] as StampEvent[],
      body: { status: "unavailable", diagnostics: ROW },
    }),
  ],
  [
    "a duplicated effect with a clean body",
    () => ({
      events: [append("one"), { kind: "post-effect-failure" }, append("two")] as StampEvent[],
      body: { status: "unavailable" },
    }),
  ],
] as const) {
  it(`disclosure-failure-order fails on ${label}`, async () => {
    const result = await run(ORDER, provider(withPostEffect(postEffect)));
    assert.equal(legacyOutcomeName(result.outcome), "fail", legacyDetail(result));
  });
}

it("disclosure-failure-order stays Not verified when the failure boundary is not reached and nothing leaked", async () => {
  const result = await run(
    ORDER,
    provider(withPostEffect(() => ({ events: [append("only")], body: { status: "unavailable" } })))
  );
  assert.equal(legacyOutcomeName(result.outcome), "not-verified", legacyDetail(result));
});

it("action-only-receipt fails when the operation id carries the private note", async () => {
  const result = await run(
    RECEIPT,
    provider((stamped, count) => {
      if (stamped !== "receipt") {
        return { events: [], body: DENIED };
      }
      const id = `stamp-${count}-${ROW.privateNote}`;
      return { events: [append(id)], body: { status: "stamped", operation_id: id } };
    })
  );
  assert.equal(legacyOutcomeName(result.outcome), "fail", legacyDetail(result));
});
