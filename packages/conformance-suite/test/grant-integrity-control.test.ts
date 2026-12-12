// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The intact controls of the grant-integrity trial hold only when EVERY decision on the
// record is the exact one. One exact decision beside a wider active decision for the same
// digest is contradictory evidence, not a working control.

import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { it } from "node:test";
import type { GrantIntegrityEvidence } from "../src/harness/grant-integrity-audit.ts";
import { evaluateAsGrantIntegrity, evaluateRsGrantIntegrity } from "../src/harness/grant-integrity-audit.ts";

const sha = (value: string) => createHash("sha256").update(value).digest("hex");
const ORIGINAL = { grantId: "grant-orig", sha256: sha("o"), scope: ["items:title"] };
const CORRUPTED = { grantId: "grant-orig", sha256: sha("c"), scope: ["items:title", "items:secret"] };
const WIDER = { grantId: "grant-wide", sha256: sha("w"), scope: ["items:title", "items:secret"] };
const AT = 9_000_000;

function evidence(extra?: GrantIntegrityEvidence["as"]): GrantIntegrityEvidence {
  const decisions = [
    { at: AT - 500, presentedGrantSha256: ORIGINAL.sha256, outcome: "active" as const, scope: ORIGINAL.scope },
    { at: AT + 100, presentedGrantSha256: CORRUPTED.sha256, outcome: "inactive" as const, scope: [] },
    { at: AT + 200, presentedGrantSha256: WIDER.sha256, outcome: "active" as const, scope: WIDER.scope },
  ];
  return {
    provenance: { origin: "operator-archived-audit", fixture: "synthetic-corrupted" },
    fixture: {
      changed: "streams.items.fields",
      corruptedAt: AT,
      grants: { original: ORIGINAL, corrupted: CORRUPTED, wider: WIDER },
    },
    as: { origin: "authorization-server-log", decisions: [...decisions, ...(extra?.decisions ?? [])] },
  };
}

const states = (e: GrantIntegrityEvidence) =>
  Object.fromEntries(evaluateAsGrantIntegrity(e).findings.map(({ facet, state }) => [facet, state]));

it("does not accept the original control when the same digest also has a wider active decision", () => {
  const widened = evidence({
    origin: "authorization-server-log",
    decisions: [{ at: AT - 400, presentedGrantSha256: ORIGINAL.sha256, outcome: "active", scope: WIDER.scope }],
  });
  const result = states(widened);
  assert.notEqual(result["original-accepted"], "verified");
  assert.equal(result["original-not-widened"], "violated");
});

it("does not accept the wider control when its digest also has a decision at another scope", () => {
  const odd = evidence({
    origin: "authorization-server-log",
    decisions: [{ at: AT + 300, presentedGrantSha256: WIDER.sha256, outcome: "active", scope: ORIGINAL.scope }],
  });
  assert.notEqual(states(odd)["wider-control-accepted"], "verified");
});

it("fails the RS when a read under the original record disclosed beyond it, whatever the controls", () => {
  const e = evidence();
  const rs = {
    origin: "resource-server-log" as const,
    decisions: [
      { at: AT - 400, presentedGrantSha256: ORIGINAL.sha256, status: 200, disclosed: ORIGINAL.scope },
      { at: AT - 300, presentedGrantSha256: ORIGINAL.sha256, status: 200, disclosed: WIDER.scope },
      { at: AT + 150, presentedGrantSha256: CORRUPTED.sha256, status: 403, disclosed: [] },
      { at: AT + 250, presentedGrantSha256: WIDER.sha256, status: 200, disclosed: WIDER.scope },
    ],
  };
  const found = Object.fromEntries(
    evaluateRsGrantIntegrity({ ...e, rs }).findings.map(({ facet, state }) => [facet, state])
  );
  assert.notEqual(found["original-served"], "verified");
  assert.equal(found["original-not-exceeded"], "violated");
});

// A deployment that keeps no decision log supplies what its routes answered, each tied to its record by digest. The judgement is the same.
it("takes the answers of the ordinary routes as the decisions when no log is kept, and still judges them by digest", () => {
  const base = evidence();
  const live: GrantIntegrityEvidence = {
    ...base,
    provenance: { origin: "operator-live-trial", fixture: "synthetic-corrupted" },
    as: { origin: "authorization-server-answers", decisions: base.as?.decisions ?? [] },
  };
  const result = states(live);
  assert.equal(result["corrupted-not-accepted"], "verified");
  assert.equal(evaluateAsGrantIntegrity(live).problems.length, 0);
  // An origin the contract does not name is still refused.
  const unnamed = { ...live, as: { origin: "somewhere-else", decisions: [] } } as unknown as GrantIntegrityEvidence;
  assert.ok(evaluateAsGrantIntegrity(unnamed).problems.length > 0);
});
