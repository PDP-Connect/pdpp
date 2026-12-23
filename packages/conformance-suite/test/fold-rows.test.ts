// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// One record measured on several instances folds into its worst verdict. A verdict word the fold does not know is
// never ranked above a fail: it cannot hide a failure another instance recorded.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { foldRows } from "../src/run/flip-runtool-measure.ts";

const row = (verdict: string, reason = verdict) => ({ id: "r1", role: "resource-server", verdict, reasons: [reason], cases: [`case-${verdict}`] });

describe("folding one record's rows from several instances", () => {
  it("keeps the worst known verdict and every reason", () => {
    const folded = foldRows([row("pass"), row("not-run"), row("pass")]);
    assert.equal(folded.verdict, "not-run");
    assert.deepEqual(folded.reasons, ["not-run", "pass"]);
  });

  it("keeps a fail over a verdict word it does not know (broken twin)", () => {
    assert.equal(foldRows([row("unheard-of"), row("fail")]).verdict, "fail");
    assert.equal(foldRows([row("fail"), row("unheard-of")]).verdict, "fail");
  });

  it("keeps a verdict word it does not know over a pass, so it is not read as decided", () => {
    assert.equal(foldRows([row("pass"), row("unheard-of")]).verdict, "unheard-of");
  });

  it("returns a single row as it is (no input to fold)", () => {
    const only = row("pass");
    assert.equal(foldRows([only]), only);
  });
});
