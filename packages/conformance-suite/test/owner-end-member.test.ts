// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The owner ending built from the kit's routes. Its acknowledgement means "the product accepted the ending the suite
// sent": an ending of no grant sends nothing, so it is the suite's error, never an acknowledgement.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { CaseStop } from "../src/harness/case-stop.ts";
import { lifecycleMembersFromRoutes } from "../src/harness/families/flip-life-members.ts";
import { runFor } from "./fixtures/kit-stand-in.ts";

const run = runFor("http://127.0.0.1:1");
const members = lifecycleMembersFromRoutes({
  issueGrant: async () => null,
  run: { ...run, parameters: { ...run.parameters, routes: { ...run.parameters.routes, grantEnd: { method: "POST", url: "{as}/grants/{grantId}/end", as: "owner" } } } },
});

describe("the owner ending from the kit's routes", () => {
  it("is the suite's error, not an acknowledgement, when asked to end no grant (no input)", async () => {
    await assert.rejects(Promise.resolve(members.ownerEnd?.([], {})), (error: unknown) => error instanceof CaseStop && error.outcome.outcome === "error");
  });

  it("stops before sending when a grant has no keep or delete choice (broken twin)", async () => {
    await assert.rejects(Promise.resolve(members.ownerEnd?.(["grt_1"], {})), (error: unknown) => error instanceof CaseStop && error.outcome.outcome === "not-run");
  });
});
