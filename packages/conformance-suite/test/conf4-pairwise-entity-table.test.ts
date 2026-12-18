// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import test from "node:test";
import {
  judgePairwiseEntities,
  pairwiseGrantDigest,
  type PairwiseEntityTable,
} from "../src/harness/pairwise-entity-table.ts";

const anchor = pairwiseGrantDigest("fixture-grant");
const fixtureDigest = pairwiseGrantDigest("paired-authorized-fixture");
const captureId = (label: string) => pairwiseGrantDigest(`capture:${label}`);
const root = {
  kind: "instance" as const,
  grantDigest: anchor,
  observationAlias: "anchor-instance",
  issuer: "i",
  subject: "s",
  clientSector: "c",
  clientId: "client-a",
  entity: "e",
  source: "src",
  stream: "one",
  identifierDigest: "a".repeat(64),
};
const row = (observationAlias: string, variation: Partial<typeof root> = {}, stable = false) => ({
  ...root,
  observationAlias,
  grantDigest: pairwiseGrantDigest(observationAlias),
  identifierDigest: stable ? root.identifierDigest : "b".repeat(64),
  ...variation,
});
const rawTable = {
  provenance: "independent-synthetic-fixture",
  anchorGrantDigest: anchor,
  anchorRows: { instance: root.observationAlias },
  optionalKinds: { grantor: "absent", "id-token-sub": "absent" },
  rows: [
    root,
    row("repeat", {}, true),
    row("issuer", { issuer: "other" }),
    row("subject", { subject: "other" }),
    row("client", { clientSector: "other", clientId: "client-b" }),
    row("entity", { entity: "other" }),
    row("source", { source: "other", entity: "other" }),
    row("stream", { stream: "two", grantDigest: anchor }, true),
  ],
} as const;

function independentlyObserved<T extends { readonly rows: readonly (typeof root)[] }>(raw: T) {
  const rows = raw.rows.map((r) => ({
    ...r,
    captureDigest: captureId(`${r.kind}:${r.observationAlias}`),
    artifactDigest: captureId(`grant:${r.grantDigest}`),
  }));
  return {
    ...raw,
    fixtureDigest,
    rows,
    independentBindings: rows.map((r) => ({
      ...r,
      fixtureDigest,
      provenance: "independent-synthetic-binding" as const,
      channel: "issued-grant" as const,
    })),
    absence: {
      grantor: absence("grantor"),
      "id-token-sub": absence("id-token"),
    },
  };
}
function absence(name: string) {
  return {
    provenance: "independent-synthetic-absence" as const,
    anchorGrantDigest: anchor,
    fixtureDigest,
    auditDigest: captureId(name),
    observedAbsent: true as const,
  };
}
const table = independentlyObserved(rawTable) satisfies PairwiseEntityTable;

test("each independent instance scope limb is indispensable and anchored to the exact grant", () => {
  assert.equal(judgePairwiseEntities(table, anchor)["7-1398-5"].outcome, "pass");
  for (const omitted of table.rows.slice(1)) {
    assert.equal(
      judgePairwiseEntities({ ...table, rows: table.rows.filter((r) => r !== omitted) }, anchor)["7-1398-5"].outcome,
      "not-run"
    );
  }
  assert.equal(judgePairwiseEntities(table, pairwiseGrantDigest("other"))["7-1398-5"].outcome, "not-run");
});

test("reassignment, client collapse or inconsistent stream handles produce a distinct failure", () => {
  for (const bad of [
    row("wrong client", { clientSector: "third", clientId: "client-c" }, true),
    row("reused entity", { entity: "other" }, true),
    row("different stream handle", { stream: "third", grantDigest: anchor }),
  ]) {
    assert.equal(
      judgePairwiseEntities(independentlyObserved({ ...rawTable, rows: [...rawTable.rows, bad] }), anchor)["7-1398-5"]
        .outcome,
      "fail"
    );
  }
  assert.equal(judgePairwiseEntities(table, anchor)["AS-29a"].outcome, "not-run");
});

test("subject, grantor and optional ID-token subject remain independently attributed", () => {
  const roles = ["subject", "grantor", "id-token-sub"] as const;
  const rows = roles.flatMap((kind) => [
    { ...root, kind, observationAlias: kind },
    {
      ...row(`${kind}-other`, { clientSector: "other", clientId: "client-b" }),
      kind,
    },
    { ...row(`${kind}-repeat`, {}, true), kind },
    {
      ...row(`${kind}-different-entity`, {
        entity: "other",
        ...(kind === "subject" ? { subject: "other" } : {}),
      }),
      kind,
    },
  ]);
  const inputs = {
    ...rawTable,
    anchorRows: {
      ...table.anchorRows,
      subject: "subject",
      grantor: "grantor",
      "id-token-sub": "id-token-sub",
    },
    optionalKinds: { grantor: "present", "id-token-sub": "present" },
    rows: [...rawTable.rows, ...rows],
  } as const;
  const captured = inputs.rows.map((r) => ({
    ...r,
    captureDigest: captureId(`${r.kind}:${r.observationAlias}`),
    artifactDigest: captureId(`${r.kind === "id-token-sub" ? "verified-id-token" : "grant"}:${r.grantDigest}`),
  }));
  const together = {
    ...inputs,
    rows: captured,
    fixtureDigest,
    independentBindings: captured.map((r) => ({
      ...r,
      fixtureDigest,
      provenance: "independent-synthetic-binding" as const,
      channel: r.kind === "id-token-sub" ? ("verified-id-token" as const) : ("issued-grant" as const),
    })),
  } satisfies PairwiseEntityTable;
  assert.equal(judgePairwiseEntities(together, anchor)["AS-29a"].outcome, "pass");
  assert.equal(judgePairwiseEntities(together, anchor)["7.4-2b"].outcome, "pass");

  const grantArtifact = together.rows.find(({ kind }) => kind === "grantor")?.artifactDigest;
  assert.ok(grantArtifact);
  const wrongChannel = (r: (typeof captured)[number]) =>
    r.kind === "id-token-sub" ? { ...r, artifactDigest: grantArtifact } : r;
  assert.equal(
    judgePairwiseEntities(
      {
        ...together,
        rows: together.rows.map(wrongChannel),
        independentBindings: together.independentBindings.map((r) => ({
          ...r,
          ...wrongChannel(r),
        })),
      },
      anchor
    )["AS-29a"].outcome,
    "not-run"
  );

  const missing = {
    ...together,
    rows: together.rows.filter(({ observationAlias }) => observationAlias !== "id-token-sub-other"),
  };
  assert.equal(judgePairwiseEntities(missing, anchor)["AS-29a"].outcome, "not-run");
  assert.equal(judgePairwiseEntities(missing, anchor)["7.4-2b"].outcome, "pass");
  const reused = {
    ...together,
    rows: together.rows.map((r) =>
      r.observationAlias === "grantor-different-entity" ? { ...r, identifierDigest: root.identifierDigest } : r
    ),
  };
  assert.equal(judgePairwiseEntities(reused, anchor)["7.4-2b"].outcome, "fail");
});

test("fixture labels and uncorroborated axes do not establish entity bindings", () => {
  assert.equal(judgePairwiseEntities(rawTable, anchor)["7-1398-5"].outcome, "not-run");
  const foreign = {
    ...table,
    independentBindings: table.independentBindings.map((r) =>
      r.observationAlias === "issuer" ? { ...r, fixtureDigest: captureId("foreign") } : r
    ),
  };
  assert.equal(judgePairwiseEntities(foreign, anchor)["7-1398-5"].outcome, "not-run");
  const reused = {
    ...table,
    independentBindings: table.independentBindings.map((r) =>
      r.observationAlias === "entity" ? { ...r, issuer: "foreign-issuer" } : r
    ),
  };
  assert.equal(judgePairwiseEntities(reused, anchor)["7-1398-5"].outcome, "not-run");
});
