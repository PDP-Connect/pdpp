// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import test from "node:test";
import type { ConsentBindingReceipt, ExpectedTerms } from "../src/harness/retained-consent-binding.ts";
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

// Independent, inert inputs to the comparator, not a capture or approval of any product.
const declarationPair = [
  { revision: "catalog-v1", floors: { articles: ["entry_key", "written_on"], topics: ["record_key"] } },
  { revision: "catalog-v2", floors: { articles: ["entry_key", "edited_on"], topics: ["record_key", "category"] } },
] as const;
const archivedApproval = {
  grantId: "sample-grant", subjectAlias: "sample-owner", revision: "review-v1", declarationRevision: "catalog-v1",
  requestTerms: { purposeCode: "sample", purposeDescription: "Group sample entries", retention: { days: 3 } },
};
const archivedReadbacks: readonly ConsentBindingReceipt[] = [
  {
    grantId: "sample-grant", subjectAlias: "sample-owner", revision: "review-v1", provenance: "independent-owner-readback",
    floor: { stream: "articles", requiredFields: ["written_on", "entry_key"] },
    terms: {
      id: "sample-terms", version: "v3", source: "request", purposeCode: "sample",
      purposeDescription: "Group sample entries", retention: { days: 3 },
    },
  },
  {
    grantId: "sample-grant", subjectAlias: "sample-owner", revision: "review-v1", provenance: "independent-owner-readback",
    floor: { stream: "topics", requiredFields: ["record_key"] },
    terms: null,
  },
];
const archivedTerms: ExpectedTerms = {
  grantId: "sample-grant", subjectAlias: "sample-owner", revision: "review-v1",
  provenance: "independent-authorized-input", standingAuthorized: false,
  terms: {
    id: "sample-terms", version: "v3", source: "request", purposeCode: "sample",
    purposeDescription: "Group sample entries", retention: { days: 3 },
  },
};

test("separate stored inputs preserve both schema floors from the approved declaration and the exact terms", () => {
  const [selected, current] = declarationPair;
  assert.equal(selected.revision, archivedApproval.declarationRevision);
  assert.notEqual(current.revision, archivedApproval.declarationRevision);
  const [articles, topics] = archivedReadbacks;
  assert.ok(articles && topics);
  for (const [stream, readback] of [["articles", articles], ["topics", topics]] as const) {
    const floor = { ...archivedApproval, stream, requiredFields: selected.floors[stream] };
    assert.equal(judgeRetainedFloor(readback, floor), "pass");
    assert.equal(judgeRetainedFloor(readback, { ...floor, requiredFields: current.floors[stream] }), "fail");
  }
  assert.equal(judgeRetainedRecipientTerms(articles, archivedTerms, archivedApproval), "pass");
});

test("missing, stale and differently sourced readbacks do not establish retained consent", () => {
  const [articles] = archivedReadbacks;
  assert.ok(articles);
  const floor = { ...archivedApproval, stream: "articles", requiredFields: declarationPair[0].floors.articles };
  assert.equal(judgeRetainedFloor(undefined, floor), "not-run");
  assert.equal(judgeRetainedFloor({ ...articles, floor: null }, floor), "fail");
  assert.equal(judgeRetainedFloor({ ...articles, revision: "review-v0" }, floor), "fail");
  assert.equal(judgeRetainedFloor({ ...articles, grantId: "unrelated-sample" }, floor), "not-run");
  assert.equal(judgeRetainedRecipientTerms(articles, undefined, archivedApproval), "not-run");
  assert.equal(judgeRetainedRecipientTerms(articles, { ...archivedTerms, grantId: "unrelated-sample" }, archivedApproval), "not-run");
  assert.equal(judgeRetainedRecipientTerms({ ...articles, revision: "review-v0" }, archivedTerms, archivedApproval), "fail");
  const copiedTerms = { ...archivedTerms, provenance: "copy-of-readback" as unknown as ExpectedTerms["provenance"] };
  assert.equal(judgeRetainedRecipientTerms(articles, copiedTerms, archivedApproval), "not-run");
});

test("an ambiguous declaration floor does not certify a distinct retained field", () => {
  const [articles] = archivedReadbacks;
  assert.ok(articles);
  const floor = { ...archivedApproval, stream: "articles", requiredFields: ["entry_key", "entry_key"] };
  assert.equal(judgeRetainedFloor(articles, floor), "not-run");
});
