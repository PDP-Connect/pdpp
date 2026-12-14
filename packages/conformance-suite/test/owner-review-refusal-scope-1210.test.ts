// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Protected risk: a recorded owner-review 4xx stood in for the client's terminal answer. Such a 4xx, with no client-visible
// error before review and a valid control that issues, is the rejection that 6.11-14 asks for; it is never the answer that
// 6.12-13 (and Core 53, AS-53b) ask for, because the client then gets no answer at all.

import assert from "node:assert/strict";
import { test } from "node:test";
import {
  type DeferralObservation,
  judgeRefusals,
  ownerReviewRefusalRejects,
  type RefusalDecisions,
} from "../src/tests/authorization-family-support.ts";

const ACCEPTANCE = { scope: "owner", source: "test" } as const;
const decided: DeferralObservation = {
  deferral: { outcome: "decided", observed: ["direct", "pushed"] },
  responses: [],
};
const judge = (recordId: string) =>
  judgeRefusals(
    {} as RefusalDecisions,
    [0],
    "Matched authorization request decisions",
    ACCEPTANCE,
    new Map([[0, decided]]),
    false,
    false,
    ownerReviewRefusalRejects(recordId)
  );

test("one run: an owner-review 4xx passes the rejection duty 6.11-14 and fails the terminal-answer duty 6.12-13", () => {
  assert.equal(judge("6.11-14").outcome, "pass");
  assert.equal(judge("6.R1202-1").outcome, "pass");
  const dead = judge("6.12-13");
  assert.equal(dead.outcome, "fail");
  assert.match(JSON.stringify(dead), /no terminal answer/u);
  for (const id of ["AS-53", "AS-53b", "6.12-12"]) {
    assert.equal(judge(id).outcome, "fail", id);
  }
});
