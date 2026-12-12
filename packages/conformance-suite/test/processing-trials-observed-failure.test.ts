// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

// A refusal or no-gesture trial passes only when no credential was issued, whatever the grants projection says.

import assert from "node:assert/strict";
import { it } from "node:test";
import { inspectTrial, PROFILE_ASSERTIONS } from "../src/tests/processing-trials.ts";
import { ORACLE_ONLY } from "./fixtures/processing-profile.ts";

const NO_GESTURE = /^sole-processing-no-gesture$/u;
const REMOVED = /^remove-after-review$/u;
const JUSTIFICATION = /^missing-justification-/u;
const EXPIRY = /^missing-or-past-expiry-/u;
const trials = PROFILE_ASSERTIONS.flatMap((assertion) => assertion.trials(ORACLE_ONLY));
const named = (pattern: RegExp) => trials.filter(({ name }) => pattern.test(name));

function conforming(step: (typeof trials)[number]) {
  const observed: Record<string, unknown> = { ...step.expected };
  if (step.name.startsWith("missing-or-past-expiry")) {
    return { refusal: true, grants: {}, credentialsIssued: [] };
  }
  observed.credentialsIssued = [];
  return observed;
}

for (const pattern of [NO_GESTURE, REMOVED, JUSTIFICATION, EXPIRY]) {
  for (const step of named(pattern)) {
    it(`${step.name} accepts an empty credentials list`, () => {
      const issues = inspectTrial(step, conforming(step));
      assert.deepEqual(issues, {});
    });
    it(`${step.name} fails when a credential was issued although the grants projection is empty`, () => {
      const issues = inspectTrial(step, { ...conforming(step), credentialsIssued: ["tok"] });
      assert.equal(issues.contradiction, "credentialsIssued");
    });
  }
}

it("the refusal and no-gesture trials all exist", () => {
  assert.equal(named(NO_GESTURE).length, 1);
  assert.equal(named(REMOVED).length, 1);
  assert.ok(named(JUSTIFICATION).length >= 1);
  assert.equal(named(EXPIRY).length, 3);
});

it("training coverage does not require a particular acquisition grant name", () => {
  const assertion = PROFILE_ASSERTIONS.find(({ slug }) => slug === "training-contributing-inputs");
  assert.ok(assertion);
  const names = assertion.trials(ORACLE_ONLY).map(({ name }) => name);
  assert.ok(!names.includes("unnamed-acquisition"));
  assert.ok(names.includes("covered-derivative"));
  assert.ok(names.includes("uncovered-field"));
  assert.ok(names.includes("outside-acquisition-time"));
  assert.ok(names.includes("expired-authority"));
});
