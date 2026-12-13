// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import test from "node:test";
import { judgeRetainedFloor, judgeRetainedRecipientTerms } from "../src/harness/retained-consent-binding.ts";

const approval = { grantId: "grant-one", revision: "revision-two", subjectAlias: "fixture-owner" };
const terms = {
  id: "terms-one", version: "v2", source: "request" as const,
  purposeCode: "analysis", purposeDescription: "Read my notes", retention: { days: 5 },
};
const receipt = { ...approval, provenance: "independent-owner-readback" as const,
  floor: { stream: "notes", requiredFields: ["id"] }, terms };
const expected = { ...approval, terms, provenance: "independent-authorized-input" as const, standingAuthorized: false };

const comparison = { ...approval, requestTerms: {
  purposeCode: terms.purposeCode, purposeDescription: terms.purposeDescription, retention: { days: 5 },
} };

test("retained review binding distinguishes same approval, stale revision, absent floor and another grant", () => {
  const input = { ...approval, stream: "notes", requiredFields: ["id"] };
  assert.equal(judgeRetainedFloor(receipt, input), "pass");
  assert.equal(judgeRetainedFloor({ ...receipt, revision: "revision-one" }, input), "fail");
  assert.equal(judgeRetainedFloor({ ...receipt, floor: null }, input), "fail");
  assert.equal(judgeRetainedFloor({ ...receipt, grantId: "other" }, input), "not-run");
  assert.equal(judgeRetainedFloor(undefined, input), "not-run");
});

test("matching text does not prove the source of the terms", () => {
  assert.equal(judgeRetainedRecipientTerms(receipt, expected, comparison), "pass");
  const standing = { ...terms, source: "recipient-standing" as const };
  assert.equal(judgeRetainedRecipientTerms({ ...receipt, terms: standing }, expected, comparison), "fail");
  assert.equal(judgeRetainedRecipientTerms({ ...receipt, subjectAlias: "other" }, expected, comparison), "not-run");
  assert.equal(judgeRetainedRecipientTerms(receipt, { ...expected, terms: standing }, comparison), "not-run");
  assert.equal(judgeRetainedRecipientTerms({ ...receipt, terms: standing }, { ...expected, standingAuthorized: true, terms: standing }, comparison), "pass");
});

test("two matching copies of terms that contradict this request cannot prove a binding", () => {
  for (const changed of [
    { purposeCode: "different" },
    { purposeDescription: "Different use" },
    { retention: { days: 10 } },
  ]) {
    const substituted = { ...terms, ...changed };
    assert.equal(judgeRetainedRecipientTerms(
      { ...receipt, terms: substituted }, { ...expected, terms: substituted }, comparison,
    ), "not-run");
    assert.equal(judgeRetainedRecipientTerms(
      { ...receipt, terms: substituted }, expected, comparison,
    ), "fail");
  }
});

test("one same-grant consent readback must carry the exact floor, including its provenance", () => {
  const input = { ...approval, stream: "notes", requiredFields: ["id", "date"] };
  assert.equal(judgeRetainedFloor({ ...receipt, floor: { stream: "notes", requiredFields: ["date", "id"] } }, input), "pass");
  for (const floor of [
    { stream: "other", requiredFields: ["id", "date"] },
    { stream: "notes", requiredFields: ["id", "date", "extra"] },
    { stream: "notes", requiredFields: ["id", "id"] },
  ]) {
    assert.equal(judgeRetainedFloor({ ...receipt, floor }, input), "fail");
  }
  assert.equal(judgeRetainedFloor({
    ...receipt, provenance: "issued-grant" as unknown as typeof receipt.provenance,
  }, input), "not-run");
});
