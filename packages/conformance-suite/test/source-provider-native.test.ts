// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import type { SourceArtifactsFamily } from "../src/harness/families/source-artifacts.ts";
import { cleanSourceDeclaration } from "../src/harness/standins/source-artifacts.ts";
import { PROVIDER_NATIVE_SOURCE_CASES } from "../src/tests/source-provider-native.ts";
import { runLegacyFamilyCase } from "./legacy-outcome-kit.ts";

const [candidate] = PROVIDER_NATIVE_SOURCE_CASES;
assert.ok(candidate);
const ACCEPTED = "https://rs.example/resource";

function family(kind: string, id: string, accepted?: string): SourceArtifactsFamily {
  const declaration = cleanSourceDeclaration();
  declaration.source = { kind, id };
  return {
    kind: "sourceArtifacts",
    limits: ["Synthetic publisher declaration"],
    declaration,
    ...(accepted === undefined ? {} : { acceptedResourceIdentifier: accepted }),
  };
}
const verdict = (value: SourceArtifactsFamily) =>
  runLegacyFamilyCase(candidate, { families: { sourceArtifacts: value } });

test("5.R936-1 passes when a provider_native source.id is the accepted resource identifier", async () => {
  assert.equal((await verdict(family("provider_native", ACCEPTED, ACCEPTED))).outcome, "pass");
});

test("5.R936-1 fails on a mismatched source.id and the sibling arm with the same declaration passes", async () => {
  assert.equal((await verdict(family("provider_native", `${ACCEPTED}/other`, ACCEPTED))).outcome, "fail");
  assert.equal((await verdict(family("provider_native", `${ACCEPTED}/other`, `${ACCEPTED}/other`))).outcome, "pass");
});

test("5.R936-1 is Not verified naming the accepted identifier when the target supplies none", async () => {
  const result = await verdict(family("provider_native", ACCEPTED));
  assert.equal(result.outcome, "not-verified");
  assert.ok(result.outcome === "not-verified" && result.missingInput.includes("accepted"));
});

test("5.R936-1 is Not applicable to a connector source, whatever the accepted identifier", async () => {
  assert.equal((await verdict(family("connector", "urn:example:source"))).outcome, "not-applicable");
});
