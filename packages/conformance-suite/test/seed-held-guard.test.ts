// A grant that names an instance the product does not hold can be approved by no one. The suite reads what the
// product holds from its own seed read-back; when the seed reported nothing, the case is not run, never "assume held".
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { CaseStop } from "../src/harness/case-stop.ts";
import { requireHeld } from "../src/targets/http-target.ts";

const codeOf = (error: unknown) => (error instanceof CaseStop && error.outcome.outcome === "not-run" ? error.outcome.reason.code : undefined);
const selection = (...instanceIds: string[]) => [{ instanceIds }];

describe("a grant selection against the instances the seed read back", () => {
  it("passes when every named instance is held", () => {
    assert.doesNotThrow(() => requireHeld(["a", "b"], selection("a", "b")));
  });

  it("is not run when the selection names an instance the product does not hold (broken twin)", () => {
    assert.throws(() => requireHeld(["a"], selection("a", "b")), (error) => codeOf(error) === "fixture:seed-not-present");
  });

  it("is not run when the seed reported no held instances at all (no input)", () => {
    assert.throws(() => requireHeld(undefined, selection("a")), (error) => codeOf(error) === "fixture:seed-not-present");
  });
});
