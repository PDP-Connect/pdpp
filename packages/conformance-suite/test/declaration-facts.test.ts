// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The declaration fixtures and controls the suite derives from the product's own owner read of a stream's metadata
// (seed/declaration-facts.ts).
//
// Protected risk: a control or fixture offered for a stream the product did not keep as the suite declared it, which would
// let a case judge a declaration the product never held; or a fixture left out for a product that did keep it, which leaves
// the rules that need it not run (4.6-8, 5.3-7, 5.5-5).

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { CaseStop } from "../src/harness/case-stop.ts";
import { declarationControls, declarationFacts, type StreamMetadataRead } from "../src/harness/seed/declaration-facts.ts";
import { selectionDescriptors } from "../src/harness/seed/selection-seed.ts";

const { document } = selectionDescriptors();
const declaredStreams = document.streams as readonly Record<string, unknown>[];

/** A product that keeps every stream as declared and serves it as owner stream metadata. */
function keepsAsDeclared(change: (stream: Record<string, unknown>) => Record<string, unknown> = (stream) => stream): StreamMetadataRead {
  return async (name) => {
    const stream = declaredStreams.find((row) => row.name === name);
    return stream && { object: "stream_metadata", ...change(stream) };
  };
}

describe("declaration controls read the product's stream metadata", () => {
  it("name the fixture's streams when the product kept them as declared", async () => {
    const controls = declarationControls(keepsAsDeclared());
    assert.deepEqual(await controls.declareFieldsOnlySelection(), { stream: "fixture_fields_only", field: "title" });
    assert.deepEqual(await controls.declareNullableConsentTime(), {
      stream: "fixture_nullable_time",
      field: "reported_day",
      schema: { type: ["string", "null"], format: "date" },
    });
  });

  it("stop naming the control when the product did not keep the shape", async () => {
    const controls = declarationControls(keepsAsDeclared((stream) => ({ ...stream, selection: { fields: true, resources: true } })));
    await assert.rejects(controls.declareFieldsOnlySelection(), (error) => error instanceof CaseStop && error.outcome.reason.code === "control:controls.declareFieldsOnlySelection");
  });

  it("stop when the product serves no metadata", async () => {
    const controls = declarationControls(async () => undefined);
    await assert.rejects(controls.declareFieldsOnlySelection(), CaseStop);
    assert.equal(await controls.declareNullableConsentTime(), null);
  });
});

describe("declaration facts", () => {
  it("give the compound key, the temporal declarations and the untagged label the product kept", async () => {
    const facts = await declarationFacts(keepsAsDeclared(), document);
    assert.deepEqual(facts.compoundResource, { stream: "fixture_editions", key: ["id", "edition"], components: ["Catalogue A", "Second"] });
    assert.equal(facts.temporalSortDeclarations?.length, 2);
    assert.deepEqual(facts.untaggedLabel, { member: "display.name", text: "Conformance selection fixture" });
  });

  it("leave out what the product's metadata does not show", async () => {
    const facts = await declarationFacts(keepsAsDeclared((stream) => ({ ...stream, primary_key: ["id"] })), {
      ...document,
      display: { name: "Fixture", default_language: "en" },
    });
    assert.equal(facts.compoundResource, undefined);
    assert.equal(facts.untaggedLabel, undefined);
  });

  it("give nothing when no stream is served", async () => {
    assert.deepEqual(await declarationFacts(async () => undefined, document), {});
  });
});
