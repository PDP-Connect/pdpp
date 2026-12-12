// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import { makeContext, runCase } from "../src/harness/runner.ts";
import { RECORD_DISCLOSURE_CASES, readEnvelopeDisclosure } from "../src/tests/record-disclosure.ts";
import { legacyOutcomeName } from "./legacy-outcome-kit.ts";

test("4.3-5 requires the rendered disclosure instead of adapter conclusions", () => {
  const adapterOnly = { identifiesRecord: true, explainsIdentifierRemainsWhenFieldWithheld: true };
  assert.equal(readEnvelopeDisclosure({ ...adapterOnly, listedForRestrictedStream: "" }), "missing");
  const rendered = {
    listedForRestrictedStream: "Record key, stream name and connection handle",
    statement: "The record key is outside the shared fields. Leaving the key field out does not hide its value.",
  };
  assert.equal(readEnvelopeDisclosure(rendered), "observed");
  assert.equal(readEnvelopeDisclosure({ ...rendered, statement: "Some identifiers stay available." }), "unrecognized");
  assert.equal(readEnvelopeDisclosure(adapterOnly as { statement?: string }), "uncaptured");
});

const RENDERED = {
  listedForRestrictedStream: "Record key, stream name and connection handle",
  statement: "The record key is outside the shared fields. Leaving the key field out does not hide its value.",
};

test("4.3-5 rejects negated, unrelated or incomplete wording", () => {
  const read = (patch: object) => readEnvelopeDisclosure({ ...RENDERED, ...patch });
  assert.equal(
    read({
      listedForRestrictedStream: "No record key and no stream name are shown for this stream.",
      statement: "The record key is not outside the shared fields, and it is false that leaving it out does not hide its value.",
    }),
    "unrecognized"
  );
  assert.equal(
    read({
      statement: "The record key is not outside the shared fields, and it is false that leaving it out does not hide its value.",
    }),
    "unrecognized"
  );
  assert.equal(
    read({ statement: "Something unrelated is outside the shared fields. Leaving a field out does not hide its value." }),
    "unrecognized"
  );
  assert.equal(read({ listedForRestrictedStream: "Record key and stream name" }), "unrecognized");
  assert.equal(read({ statement: "" }), "missing");
});

async function outcomeFor(disclosure: Record<string, unknown> | null) {
  const record = RECORD_DISCLOSURE_CASES.find(({ caseId }) => caseId.startsWith("4.3-5/"));
  assert.ok(record);
  const fixture = {
    controlStream: "control",
    restrictedStream: "restricted",
    openReview: () =>
      Promise.resolve({
        disclosure,
        decide: () => Promise.resolve({ outcome: "issued" as const, grantedStreams: ["control", "restricted"] }),
      }),
  };
  const adapter = { baseUrl: "https://fixture.invalid", envelopeConsentFixture: () => Promise.resolve(fixture) };
  return runCase(record, makeContext(adapter as never, []));
}

test("4.3-5 fails a captured review with a missing or wrong disclosure, and is not run only when nothing was captured", async () => {
  assert.equal(legacyOutcomeName((await outcomeFor(RENDERED)).outcome), "pass");
  assert.equal(legacyOutcomeName((await outcomeFor({ statement: "", listedForRestrictedStream: "" })).outcome), "fail");
  assert.equal(
    legacyOutcomeName(
      (await outcomeFor({ ...RENDERED, statement: "The record key is hidden when its field is withheld." })).outcome
    ),
    "fail"
  );
  assert.notEqual(legacyOutcomeName((await outcomeFor(null)).outcome), "fail");
});
