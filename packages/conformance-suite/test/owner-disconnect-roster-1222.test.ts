// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// P1-1 on a shared server: the disconnect review also lists grants that earlier cases made for the same client. The
// check needs the two named grants and keep/delete with neither preselected on every row, not a fixed row count.

import assert from "node:assert/strict";
import { it } from "node:test";
import type { PdppResponse } from "../src/harness/http.ts";
import { offersEveryChoice } from "../src/tests/owner-lifecycle-ending.ts";

const row = (grantId: string, selected?: string) => ({ grantId, choices: ["keep", "delete"], ...(selected && { selected }) });
const reply = (grants: readonly unknown[]) => ({ status: 200, json: { grants } }) as unknown as PdppResponse;

it("passes with the two named grants among other grants of the same client", () => {
  assert.equal(offersEveryChoice(reply([row("a"), row("x"), row("b"), row("y")]), ["a", "b"]), true);
});

it("fails when a named grant is missing", () => {
  assert.equal(offersEveryChoice(reply([row("a"), row("x")]), ["a", "b"]), false);
});

it("fails when any listed row has a preselected choice", () => {
  assert.equal(offersEveryChoice(reply([row("a"), row("b"), row("x", "keep")]), ["a", "b"]), false);
});
