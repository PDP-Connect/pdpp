// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import { hostedIdentityPolicyVerdict } from "../src/tests/authorization-family-admission.ts";
import { reason } from "../src/report/verdict.ts";

const valid = { outcome: "pass", evidence: [{ source: "valid control", observation: "accepted" }] } as const;
const refused = { outcome: "pass", evidence: [{ source: "policy control", observation: "denied for policy" }] } as const;

test("distinct denial labels do not certify policy separation without positive admission", () => {
  const undecided = { outcome: "inconclusive", reason: reason.rerun("no decision") } as const;
  assert.equal(hostedIdentityPolicyVerdict(undecided, refused), undecided);
  const fail = { outcome: "fail", detail: "valid identity rejected", evidence: valid.evidence } as const;
  assert.equal(hostedIdentityPolicyVerdict(fail, refused), fail);
  const result = hostedIdentityPolicyVerdict(valid, refused);
  assert.equal(result.outcome, "pass");
  if (result.outcome === "pass") {
    assert.deepEqual(result.evidence.map(({ source }) => source), ["valid control", "policy control"]);
  }
});
