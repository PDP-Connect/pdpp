// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import { independentRevision } from "../src/harness/declaration-snapshot-revisions.ts";

test("no boot revision and no review capture: nothing is known, so a grant's own revision is never learned", () => {
  assert.equal(independentRevision(undefined, new Set()), undefined);
});

test("two different captured revisions: nothing is known", () => {
  assert.equal(independentRevision(undefined, new Set(["r1", "r2"])), undefined);
});

test("one captured revision is known", () => {
  assert.equal(independentRevision(undefined, new Set(["r1"])), "r1");
});

test("the boot revision wins over captures", () => {
  assert.equal(independentRevision("boot", new Set(["r1"])), "boot");
});
