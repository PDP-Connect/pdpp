// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import type { AuthorizationReview } from "../src/harness/families/authorization.ts";
import type { DisclosureStatement } from "../src/harness/selection-fixture.ts";
import { createAuthorizationStandIn } from "../src/harness/standins/authorization.ts";
import { buildAssessmentPlan } from "../src/report/plan.ts";
import { AUTHORIZATION_CASES } from "../src/tests/authorization-family.ts";
import { runLegacyFamilyAssertions } from "./legacy-outcome-kit.ts";
import type { LegacyAssertionResult } from "./legacy-view.ts";

const HELD = "AS-45/authorization-family-post-ending-disclosure";
const PROCESSORS = "AS-56a/authorization-family-independent-recipient-disclosure";
const MINIMIZATION = "S11-data-minimization-2/authorization-family-requested-streams-and-fields-displayed";
const ENVELOPE_COPY = "Every disclosed record includes the record key, stream name, and connection handle.";
const NEEDS_REVIEW = /needs review of the captured page/iu;

type EditReview = (review: AuthorizationReview) => AuthorizationReview;
type RowEdit = (row: DisclosureStatement) => readonly DisclosureStatement[];

function editRows(edit: RowEdit): EditReview {
  return (review) => {
    assert.ok(review.shown?.disclosureStatements);
    const disclosureStatements = review.shown.disclosureStatements.flatMap(edit);
    return { ...review, shown: { ...review.shown, disclosureStatements } };
  };
}

function resultFor(results: readonly LegacyAssertionResult[], recordId: string) {
  const result = results.find(
    ({ caseId }) => caseId.endsWith(`@${recordId}`) || (!caseId.includes("@") && caseId.startsWith(`${recordId}/`))
  );
  assert.ok(result, recordId);
  return result;
}

function observe(prefix: string, edit: EditReview = (review) => review) {
  const probe = AUTHORIZATION_CASES.find(({ caseId }) => caseId.startsWith(prefix));
  assert.ok(probe, prefix);
  const standIn = createAuthorizationStandIn();
  const { review } = standIn;
  assert.ok(review);
  const authorization = {
    ...standIn,
    async review(...args: Parameters<typeof review>) {
      const response = await review(...args);
      return response === null || response instanceof Response ? response : edit(response);
    },
  };
  return runLegacyFamilyAssertions(probe, { families: { authorization } });
}

function needsReview(result: LegacyAssertionResult, rawText: string) {
  assert.equal(result.outcome, "not-verified", result.caseId);
  assert.match(result.missingInput, NEEDS_REVIEW);
  assert.ok(!JSON.stringify(result).includes(rawText), "the outcome must not retain the captured wording");
}

for (const duration of ["30 days", "720 hours", "720.0 hours", "PT720H", "P29DT24H"]) {
  test(`the same display duration ${duration} is recognized with disposal in a separate row`, async () => {
    const results = await observe(
      HELD,
      editRows((row) =>
        row.facet === "retention-limit-bounds"
          ? [
              { ...row, text: `The retention limit is ${duration}.` },
              { ...row, text: "The app will delete the data when that limit is reached." },
            ]
          : [row]
      )
    );
    for (const id of ["AS-45", "6.R1290-1", "6.R1298-1"]) {
      assert.equal(resultFor(results, id).outcome, "pass", id);
    }
  });
}

test("the expiry action can be captured in a different, unlabelled row", async () => {
  const results = await observe(
    HELD,
    editRows((row) =>
      row.facet === "retention-limit-bounds"
        ? [
            { ...row, text: "30-day retention limit." },
            { language: "en", text: "The app will delete the data when that limit is reached." },
          ]
        : [row]
    )
  );
  for (const id of ["AS-45", "6.R1290-1", "6.R1298-1"]) {
    assert.equal(resultFor(results, id).outcome, "pass", id);
  }
});

test("unrecognized relevant held-data wording is neither a fail nor a pass", async () => {
  const rawText = "A rotating arrangement governs the remaining material.";
  const limited = await observe(
    HELD,
    editRows((row) => (row.facet === "retention-limit-bounds" ? [{ ...row, text: rawText }] : [row]))
  );
  for (const id of ["AS-45", "6.R1290-1", "6.R1298-1"]) {
    needsReview(resultFor(limited, id), rawText);
  }
  const held = await observe(
    HELD,
    editRows((row) => (row.facet === "erasure-scope" ? [{ ...row, text: rawText }] : [row]))
  );
  needsReview(resultFor(held, "AS-45"), rawText);
});

test("affirmative copy does not settle other unrecognized wording in the same section", async () => {
  const rawText = "An additional arrangement applies to the archive.";
  const bounded = await observe(
    HELD,
    editRows((row) => (row.facet === "retention-limit-bounds" ? [row, { ...row, text: rawText }] : [row]))
  );
  for (const id of ["AS-45", "6.R1290-1", "6.R1298-1"]) {
    needsReview(resultFor(bounded, id), rawText);
  }

  const envelope = await observe("AS-31a/authorization-family-", (review) => ({
    ...review,
    renderedHtml: (review.renderedHtml ?? "").replace(ENVELOPE_COPY, `${ENVELOPE_COPY} ${rawText}`),
  }));
  needsReview(resultFor(envelope, "AS-31c"), rawText);
});

test("an affirming row does not excuse an explicitly different retention limit", async () => {
  const results = await observe(
    HELD,
    editRows((row) =>
      row.facet === "retention-limit-bounds" ? [row, { ...row, text: "The retention limit is 31 days." }] : [row]
    )
  );
  for (const id of ["AS-45", "6.R1290-1", "6.R1298-1"]) {
    assert.equal(resultFor(results, id).outcome, "fail", id);
  }
});

test("the owner can decline in a separate, affirming row without literal decline wording", async () => {
  const results = await observe(
    HELD,
    editRows((row) =>
      row.facet === "no-retention-limit"
        ? [
            { ...row, text: "There is no stated retention limit." },
            { ...row, text: "The app may keep the data until it receives a deletion request." },
            { ...row, facet: "owner-can-decline-unlimited", text: "You may turn down this request." },
          ]
        : [row]
    )
  );
  for (const id of ["AS-45", "6.R1290-1", "6.R1298-1"]) {
    assert.equal(resultFor(results, id).outcome, "pass", id);
  }
});

test("unrecognized processor wording is left for review without changing functional refusal", async () => {
  const rawText = "Arrangements for service work are described separately.";
  const results = await observe(
    PROCESSORS,
    editRows((row) => (row.facet === "processor-acting-for-client" ? [{ ...row, text: rawText }] : [row]))
  );
  needsReview(resultFor(results, "AS-56b"), rawText);
  for (const id of ["AS-56a", "AS-56c", "AS-56d"]) {
    assert.equal(resultFor(results, id).outcome, "pass", id);
  }
});

test("technical prevention is judged only for the independent-recipient duty, not explicit disclaimers", async () => {
  const results = await observe(
    PROCESSORS,
    editRows((row) => {
      if (row.facet === "independent-recipient-restriction") {
        return [row, { ...row, text: "Nothing technically prevents the app from sharing data." }];
      }
      if (row.facet === "processor-acting-for-client") {
        return [row, { ...row, text: "The local dialog technically prevents double submission." }];
      }
      return [row];
    })
  );
  assert.equal(resultFor(results, "AS-56c").outcome, "pass");

  const contradicted = await observe(
    PROCESSORS,
    editRows((row) =>
      row.facet === "independent-recipient-restriction"
        ? [{ ...row, text: "This restriction technically prevents onward disclosure." }]
        : [row]
    )
  );
  assert.equal(resultFor(contradicted, "AS-56c").outcome, "fail");
});

test("unrecognized envelope wording is not an established omission", async () => {
  const rawText = "A compact identity accompanies conveyed entries throughout.";
  const results = await observe("AS-31a/authorization-family-", (review) => ({
    ...review,
    renderedHtml: (review.renderedHtml ?? "").replace(ENVELOPE_COPY, rawText),
  }));
  needsReview(resultFor(results, "AS-31c"), rawText);
  assert.equal(resultFor(results, "6.16-9").outcome, "pass");
});

test("hidden envelope wording earns no Pass; an observed empty section still Fails", async () => {
  const hidden = await observe("AS-31a/authorization-family-", (review) => ({
    ...review,
    renderedHtml: (review.renderedHtml ?? "").replace(ENVELOPE_COPY, `<span hidden>${ENVELOPE_COPY}</span>`),
  }));
  needsReview(resultFor(hidden, "AS-31c"), ENVELOPE_COPY);

  const empty = await observe("AS-31a/authorization-family-", (review) => ({
    ...review,
    renderedHtml: (review.renderedHtml ?? "").replace(ENVELOPE_COPY, ""),
  }));
  assert.equal(resultFor(empty, "AS-31c").outcome, "fail");
});

test("specific requested streams and fields are decided by structured shown values, not stand-in markup", async () => {
  const good = await observe(MINIMIZATION, (review) => ({
    ...review,
    renderedHtml: "<section><h2>Your data access</h2></section>",
  }));
  assert.equal(resultFor(good, "S11-data-minimization-2").outcome, "pass");

  const unknown = await observe(MINIMIZATION, (review) => ({ ...review, shown: null }));
  assert.equal(resultFor(unknown, "S11-data-minimization-2").outcome, "not-verified");

  const wrong = await observe(MINIMIZATION, (review) => {
    assert.ok(review.shown);
    return { ...review, shown: { ...review.shown, streams: [] } };
  });
  assert.equal(resultFor(wrong, "S11-data-minimization-2").outcome, "fail");
});

test("the normal AS plan still includes every exercised review duty", () => {
  const plan = buildAssessmentPlan({ roles: ["authorization-server"] });
  for (const id of ["AS-45", "6.R1290-1", "6.R1298-1", "AS-56b", "AS-31c", "S11-data-minimization-2"]) {
    assert.ok(
      plan.entries.some(({ kind, record }) => record.id === id && kind === "cases"),
      id
    );
  }
});

test("erasure wording the suite does not recognise is routed to review, never reported missing", async () => {
  const sentence = "You may request erasure whenever the application still possesses your information.";
  const results = await observe(
    HELD,
    editRows((row) => (row.facet === "erasure-scope" ? [{ ...row, text: sentence }] : [row]))
  );
  assert.notEqual(resultFor(results, "AS-45").outcome, "fail");
  assert.equal(resultFor(results, "AS-45").outcome, "not-verified");
});

test("decline wording outside the unlimited-retention slice is not inferred absent", async () => {
  const results = await observe(
    HELD,
    editRows((row) =>
      row.facet === "owner-can-decline-unlimited"
        ? [{ ...row, text: "Nothing obliges you to proceed with this request." }]
        : [row]
    )
  );
  assert.notEqual(resultFor(results, "6.R1298-1").outcome, "fail");
});
