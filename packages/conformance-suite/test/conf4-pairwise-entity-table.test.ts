// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import test from "node:test";
import { judgePairwiseEntities, pairwiseGrantDigest, type PairwiseEntityTable } from "../src/harness/pairwise-entity-table.ts";

const anchor = pairwiseGrantDigest("fixture-grant");
const root = { kind: "instance" as const, grantDigest: anchor, observationAlias: "anchor-instance",
  issuer: "i", subject: "s", clientSector: "c", entity: "e", source: "src", stream: "one", identifierDigest: "a".repeat(64) };
const row = (observationAlias: string, variation: Partial<typeof root> = {}, stable = false) => ({
  ...root, observationAlias, grantDigest: pairwiseGrantDigest(observationAlias), identifierDigest: stable ? root.identifierDigest : "b".repeat(64), ...variation,
});
const table = {
  provenance: "independent-synthetic-fixture", anchorGrantDigest: anchor, anchorRows: { instance: root.observationAlias },
  optionalKinds: { grantor: "absent", "id-token-sub": "absent" },
  rows: [root, row("repeat", {}, true), row("issuer", { issuer: "other" }), row("subject", { subject: "other" }),
    row("client", { clientSector: "other" }), row("entity", { entity: "other" }),
    row("source", { source: "other", entity: "other" }),
    row("stream", { stream: "two", grantDigest: anchor }, true)],
} as const satisfies PairwiseEntityTable;

test("each independent instance scope limb is indispensable and anchored to the exact grant", () => {
  assert.equal(judgePairwiseEntities(table, anchor)["7-1398-5"].outcome, "pass");
  for (const omitted of table.rows.slice(1)) {
    assert.equal(judgePairwiseEntities({ ...table, rows: table.rows.filter((r) => r !== omitted) }, anchor)["7-1398-5"].outcome, "not-run");
  }
  assert.equal(judgePairwiseEntities(table, pairwiseGrantDigest("other"))["7-1398-5"].outcome, "not-run");
});

test("reassignment, client collapse or inconsistent stream handles produce a distinct failure", () => {
  for (const bad of [row("wrong client", { clientSector: "other" }, true), row("reused entity", { entity: "other" }, true),
    row("different stream handle", { stream: "third", grantDigest: anchor })]) {
    assert.equal(judgePairwiseEntities({ ...table, rows: [...table.rows, bad] }, anchor)["7-1398-5"].outcome, "fail");
  }
  assert.equal(judgePairwiseEntities(table, anchor)["AS-29a"].outcome, "not-run");
});

test("subject, grantor and optional ID-token subject remain independently attributed", () => {
  const roles = ["subject", "grantor", "id-token-sub"] as const;
  const rows = roles.flatMap((kind) => [
    { ...root, kind, observationAlias: kind },
    { ...row(`${kind}-other`, { clientSector: "other" }), kind },
    { ...row(`${kind}-repeat`, {}, true), kind },
    { ...row(`${kind}-different-entity`, { entity: "other", ...(kind === "subject" ? { subject: "other" } : {}) }), kind },
  ]);
  const together = {
    ...table, anchorRows: { ...table.anchorRows, subject: "subject", grantor: "grantor", "id-token-sub": "id-token-sub" },
    optionalKinds: { grantor: "present", "id-token-sub": "present" }, rows: [...table.rows, ...rows],
  } as const satisfies PairwiseEntityTable;
  assert.equal(judgePairwiseEntities(together, anchor)["AS-29a"].outcome, "pass");
  assert.equal(judgePairwiseEntities(together, anchor)["7.4-2b"].outcome, "pass");

  const missing = { ...together, rows: together.rows.filter(({ observationAlias }) => observationAlias !== "id-token-sub-other") };
  assert.equal(judgePairwiseEntities(missing, anchor)["AS-29a"].outcome, "not-run");
  assert.equal(judgePairwiseEntities(missing, anchor)["7.4-2b"].outcome, "pass");
  const reused = { ...together, rows: together.rows.map((r) => r.observationAlias === "grantor-different-entity" ? { ...r, identifierDigest: root.identifierDigest } : r) };
  assert.equal(judgePairwiseEntities(reused, anchor)["7.4-2b"].outcome, "fail");
});
