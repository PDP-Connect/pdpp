// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import test from "node:test";

import type { RequirementRecord } from "../src/requirements/catalog.ts";
import type { DeclaredInapplicability } from "../src/requirements/declared-outcomes.ts";
import { inapplicabilityProblem } from "../src/requirements/declared-outcomes.ts";
import { CORE_RECORDS } from "../src/requirements/records/index.ts";

// A product may be excused from a duty only when Core makes the duty conditional and the maker shows the
// condition false. These tests pin that rule on the catalog itself, then pin each decision of the Core read of the
// keyword-matched deselections (CORE-READ-55) so a later catalog edit cannot quietly widen what can be excused.

const UNCONDITIONAL_REFUSAL = /unconditional duty/u;
const SHOULD_REFUSAL = /never excused/u;
const WRONG_CONDITION = /not the planned Core condition/u;
const EVIDENCE_MISSING = /evidence/u;
const WITHOUT_CREDENTIAL = /Without such a credential/u;

const record = (id: string): RequirementRecord => {
  const found = CORE_RECORDS.find((entry) => entry.id === id);
  assert.ok(found, `${id} is not in the catalog`);
  return found;
};
const evidence = [{ source: "role manifest", observation: "The deployment does not offer this." }] as const;
const declare = (target: RequirementRecord): DeclaredInapplicability => ({
  recordId: target.id,
  condition: { coreLine: 0, condition: "" },
  evidence,
  ...("condition" in target.trigger
    ? { condition: { coreLine: target.trigger.coreLine, condition: target.trigger.condition } }
    : {}),
});

test("an unconditional record can never be excused", () => {
  const unconditional = CORE_RECORDS.filter(
    (entry) => entry.trigger.kind === "unconditional" && entry.level !== "should" && entry.level !== "should-not"
  );
  assert.ok(unconditional.length > 0);
  for (const entry of unconditional) {
    assert.match(inapplicabilityProblem(entry, declare(entry)) ?? "", UNCONDITIONAL_REFUSAL, entry.id);
  }
});

test("a SHOULD record can never be excused, whatever its trigger", () => {
  const shoulds = CORE_RECORDS.filter((entry) => entry.level === "should" || entry.level === "should-not");
  assert.ok(shoulds.length > 0);
  assert.ok(
    shoulds.some((entry) => entry.trigger.kind !== "unconditional"),
    "the catalog has a conditional SHOULD to test"
  );
  for (const entry of shoulds) {
    assert.match(inapplicabilityProblem(entry, declare(entry)) ?? "", SHOULD_REFUSAL, entry.id);
  }
});

test("a conditional MUST record is excused only by its own condition and with sourced evidence", () => {
  const eligible = CORE_RECORDS.filter(
    (entry) =>
      entry.trigger.kind !== "unconditional" &&
      entry.level !== "should" &&
      entry.level !== "should-not" &&
      entry.level !== "may"
  );
  assert.ok(eligible.some((entry) => entry.trigger.kind === "core-condition"));
  assert.ok(eligible.some((entry) => entry.trigger.kind === "optional-capability"));
  for (const entry of eligible) {
    const own = declare(entry);
    assert.equal(inapplicabilityProblem(entry, own), undefined, entry.id);
    assert.match(
      inapplicabilityProblem(entry, { ...own, condition: { ...own.condition, condition: "some other condition" } }) ??
        "",
      WRONG_CONDITION,
      `${entry.id} wrong condition`
    );
    assert.match(
      inapplicabilityProblem(entry, {
        ...own,
        condition: { ...own.condition, coreLine: own.condition.coreLine + 1 },
      }) ?? "",
      WRONG_CONDITION,
      `${entry.id} wrong line`
    );
    assert.match(
      inapplicabilityProblem(entry, { ...own, evidence: [{ source: " ", observation: "x" }] }) ?? "",
      EVIDENCE_MISSING,
      `${entry.id} blank source`
    );
  }
});

// Core read of the 55 keyword-matched deselections: which records a product may be excused from.
const EXCUSABLE_BY_ITEM: Readonly<Record<string, readonly string[]>> = {
  "live-passthrough": ["3.0-1"],
  "owner-narrowing": ["6.11-1a"],
  "representative-approval": ["6.12-2"],
  "processing-permissions": [
    "6.8-22-mn",
    "6.R1289-1",
    "6.R1296-1",
    "7-1389-5",
    "7-1650-0",
    "7-1822-0",
    "AS-36a",
    "AS-36b",
    "AS-36c",
    "AS-36e",
    "AS-36f",
    "AS-36g",
    "AS-37a",
    "AS-37e",
  ],
  "provider-actions": ["8.2-10", "8.2-11", "8.2-6", "8.2-7", "8.2-8", "8.2-9"],
  "separated-topology": [
    "8.3-1",
    "8.3-17a",
    "8.3-17b",
    "8.L2006b",
    "8.L2006c",
    "AS-18a",
    "RS-24a",
    "RS-3a",
    "S10-token-security-1",
    "S10-token-security-2",
  ],
  freshness: ["8.5-4", "8.L2197a", "8.L2197b", "RS-25e"],
  "signed-blob-redirect": ["8.L2373a"],
  expansions: ["8.12-35", "8.L2243a", "8.L2243b", "8.L2243c", "8.L2259b", "8.L2259c"],
  "token-revocation": ["S10-revocation-13"],
  "refresh-tokens": ["S10-token-security-13", "S10-token-security-15", "S10-token-security-6"],
};

test("every record the Core read found conditional on an item can be excused by its condition", () => {
  for (const [item, ids] of Object.entries(EXCUSABLE_BY_ITEM)) {
    for (const id of ids) {
      const entry = record(id);
      assert.notEqual(entry.trigger.kind, "unconditional", `${id} (${item}) must be conditional`);
      assert.equal(inapplicabilityProblem(entry, declare(entry)), undefined, `${id} (${item})`);
    }
  }
});

test("the records the Core read found unconditional or inverted stay selected for a product without the item", () => {
  // 7.2-4: "or returns a later authorization result" happens with no refresh token, so refresh-tokens never excuses it.
  assert.equal(record("7.2-4").trigger.kind, "unconditional");
  // 7.0-1, 7.0-2: Core 1333 binds the AS "Without such a credential", so the condition holds exactly when the
  // product lacks multi-grant credentials. The catalog keeps the condition's own words so only a product that has
  // such a credential can show it false.
  for (const id of ["7.0-1", "7.0-2"]) {
    const { trigger } = record(id);
    assert.equal(trigger.kind, "core-condition", id);
    assert.match("condition" in trigger ? trigger.condition : "", WITHOUT_CREDENTIAL, id);
  }
  // Core 2193 and 459 are unconditional prohibitions on every response; a product without the feature passes them
  // by inspection, so they are not excused.
  for (const id of ["8.L2193a", "4.7-28"]) {
    assert.equal(record(id).trigger.kind, "unconditional", id);
  }
});

test("a worksheet No holds a record back only when no ordinary request can show the capability absent", async () => {
  const { worksheetDeselection } = await import("../src/suite.ts");
  // An unobserved RS-18c is held for live-passthrough-like items only; freshness, signed redirects and topology run and observe.
  const answers = { freshness: false, "signed-blob-redirect": false, "separated-topology": false } as const;
  for (const id of ["RS-25a", "RS-18c", "RS-18d"]) {
    assert.equal(worksheetDeselection(record(id), answers), undefined, id);
  }
  const held = CORE_RECORDS.filter((entry) => worksheetDeselection(entry, { "live-passthrough": false }));
  assert.ok(held.length > 0, "a No for a capability no request can show absent still holds its records");
});

test("a processing-permissions No does not hold records the authorization-server metadata can show absent", async () => {
  const { worksheetDeselection } = await import("../src/suite.ts");
  for (const id of ["6.8-20", "6.8-21", "6.8-22", "6.9-2", "6.10-2"]) {
    assert.equal(worksheetDeselection(record(id), { "processing-permissions": false }), undefined, id);
  }
});
