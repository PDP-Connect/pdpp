// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import { assessArchivedTraining, TRAINING_PERMISSION } from "../src/tests/mo-archived-training.ts";

for (const id of ["AS-36c", "AS-36f", "AS-36g"] as const) {
  test(id + " never treats unsupported discovery as an enabled behavioral pass", () => {
    const absent = assessArchivedTraining({ review: "linked-metadata", permissions: [] });
    assert.equal(absent[id], "not-applicable");
    assert.equal(absent.reservedAdvertisement, "pass");

    const falseAdvertisement = assessArchivedTraining({ review: "linked-metadata", permissions: [TRAINING_PERMISSION] });
    assert.equal(falseAdvertisement.reservedAdvertisement, "fail");
    assert.equal(falseAdvertisement[id], "not-run");
    assert.equal(assessArchivedTraining({ review: "unverified", permissions: [] })[id], "not-run");
  });
}

test("Only a verified absent or empty member establishes absence", () => {
  assert.equal(assessArchivedTraining({ review: "linked-metadata", permissions: undefined })["AS-36f"], "not-applicable");
  assert.equal(assessArchivedTraining({ review: "linked-metadata", permissions: null })["AS-36f"], "not-run");
  assert.equal(assessArchivedTraining({ review: "linked-metadata", permissions: ["other-permission"] })["AS-36f"], "not-run");
  assert.equal(assessArchivedTraining()["AS-36f"], "not-run");
});
