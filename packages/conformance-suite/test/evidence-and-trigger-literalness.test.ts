// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import type { TestContext } from "node:test";
import { test } from "node:test";
import type { ResourcesFamily } from "../src/harness/families/resources.ts";
import { runFamilyAssertions } from "../src/harness/runner.ts";
import { caseRole } from "../src/report/requirements.ts";
import { TOPOLOGY_CONDITIONS } from "../src/requirements/applicability.ts";
import { clauseById } from "../src/requirements/matrix.ts";
import { CORE_RECORDS, requirementRecord } from "../src/requirements/records/index.ts";
import { normalizeSpecText } from "../src/requirements/spec-scan.ts";
import { PROFILE_EVIDENCE_CASE } from "../src/tests/resource-family-evidence-profile.ts";

const CORE = readFileSync(new URL("../spec/spec-core.md", import.meta.url), "utf8").split("\n");
const REPLY_EQUALITY_NOTE = /reply-equality duty, RS-32a, not the lookup-order duty, RS-32b/u;
const STORE = "instance-fixture";
const ORIGIN = "https://fixture.invalid";
const RECORDS = `${ORIGIN}/streams/items/records`;
const CASE = PROFILE_EVIDENCE_CASE.caseId;
const issue = (result: Awaited<ReturnType<typeof read>>, id: string) => {
  const row = result.find(({ caseId }) => caseId === `${CASE}@${id}`);
  assert.ok(row, id);
  return row;
};

function fixture(
  t: TestContext,
  options: { unknownItem?: boolean; tombstoneEvidence?: boolean } = {}
): ResourcesFamily {
  let current = "";
  let deleted = false;
  const row = (id: string) => ({ object: "record", id, instance_id: STORE, stream: "items" });
  t.mock.method(globalThis, "fetch", (input: URL | string) => {
    const url = new URL(input);
    assert.equal(url.origin, ORIGIN);
    if (url.href === `${RECORDS}/seed`) {
      return Promise.resolve(
        Response.json({
          ...row("seed"),
          ...(options.unknownItem && { evidence: [{}] }),
        })
      );
    }
    assert.equal(`${url.origin}${url.pathname}`, RECORDS);
    assert.ok(current);
    if (url.searchParams.get("changes_since") === "beginning") {
      assert.equal(deleted, false);
      return Promise.resolve(Response.json({ data: [row(current)], next_changes_since: "complete-fixture-page" }));
    }
    assert.equal(url.searchParams.get("changes_since"), "complete-fixture-page");
    assert.equal(deleted, true);
    return Promise.resolve(
      Response.json({
        data: [{ ...row(current), deleted: true, ...(options.tombstoneEvidence && { evidence: [] }) }],
      })
    );
  });
  return {
    kind: "resources",
    limits: [],
    resource: ORIGIN,
    queryBase: ORIGIN,
    protectedUrl: RECORDS,
    fixture: {
      blobs: [],
      streams: [],
      sourceId: ORIGIN,
      storedInstances: [STORE],
      cast: {
        streams: { primary: "items", related: "related", unrelated: "unrelated" },
        instances: { first: STORE, second: "second-fixture", absent: "absent-fixture" },
        orders: { key: [], time: [] },
        records: {
          absent: "absent",
          added: "added",
          blobbed: "blobbed",
          deletable: "deletable",
          invalidTime: "invalid-time",
          nullTime: "null-time",
          secondOnly: "second-only",
          shared: "seed",
        },
        time: { constrained: [], probes: [] },
        titles: { sharedFirst: "first", sharedSecond: "second" },
      },
    },
    grant: () => Promise.resolve({ token: "inert-fixture", grantId: "fixture-grant" }),
    controls: {
      write(change) {
        current = change.id;
        deleted = change.kind === "remove";
        return Promise.resolve();
      },
    },
  };
}

function read(family: ResourcesFamily) {
  return runFamilyAssertions(PROFILE_EVIDENCE_CASE, { families: { resources: family } });
}

test("no item establishes the Core 466 condition is absent, not a pass for 4.7-29a", async (t) => {
  const result = await read(fixture(t));
  const row = issue(result, "4.7-29a");
  assert.equal(row.outcome, "not-applicable");
  assert.ok(row.outcome === "not-applicable");
  assert.deepEqual(row.condition, { coreLine: 466, condition: "an item that it cannot check" });
  assert.ok(CORE[465]?.includes(row.condition.condition));
});

test("an unexplained fixture item is unresolved without its profile, not absent or sampled", async (t) => {
  const result = await read(fixture(t, { unknownItem: true }));
  assert.equal(issue(result, "4.7-29a").outcome, "not-verified");
  assert.equal(issue(result, "RS-28c").outcome, "not-verified");
});

test("the no-profile report cites only the observed read and tombstone samples", async (t) => {
  const result = await read(fixture(t));
  const ordinary = issue(result, "RS-28c");
  const tombstone = issue(result, "RS-28d");
  assert.ok(ordinary.outcome === "pass");
  assert.ok(tombstone.outcome === "pass");
  assert.ok(ordinary.testedOn?.[0].assertion.includes("item shape, references and verification were not exercised"));
  assert.ok(tombstone.testedOn?.[0].assertion.includes("evidence-only change eligibility was not exercised"));
});

test("a tombstone with an evidence member is still a failure, never a sampled pass", async (t) => {
  const result = await read(fixture(t, { tombstoneEvidence: true }));
  assert.equal(issue(result, "RS-28d").outcome, "fail");
});

test("changed triggers are literal Core or unconditional, and the reply comparison cites RS-32a", () => {
  assert.deepEqual(requirementRecord("5.8-4-cl").trigger, { kind: "unconditional" });
  assert.deepEqual(requirementRecord("5.8-4-rs").trigger, { kind: "unconditional" });
  const erasure = requirementRecord("7.18-21").trigger;
  assert.ok(erasure.kind === "core-condition");
  assert.equal(erasure.coreLine, 1650);
  const comparison = "RS-32/staged-current-schema-does-not-affect-denial";
  assert.ok(clauseById("4.7-18")?.caseIds.includes(comparison));
  assert.match(clauseById("4.7-18")?.gapNote ?? "", REPLY_EQUALITY_NOTE);
  assert.equal(caseRole(comparison), "resource-server");
});

test("every record's trigger condition is a verbatim span of the Core line it cites", () => {
  // Reports label a trigger "Core condition (line N)", so its words must be Core's, under the same plain-text
  // normalization as record text. A capability gate and a topology condition cite Core too and are held to the same rule.
  const cited = [
    ...CORE_RECORDS.map(({ id, trigger }) => ({ id, trigger })),
    ...Object.entries(TOPOLOGY_CONDITIONS).map(([id, condition]) => ({
      id,
      trigger: { kind: "core-condition" as const, ...condition },
    })),
  ];
  const paraphrased = cited.flatMap(({ id, trigger }) => {
    if (trigger.kind === "unconditional") {
      return [];
    }
    const line = normalizeSpecText(CORE[trigger.coreLine - 1] ?? "");
    const { condition } = trigger;
    return condition.trim() === condition && condition.length > 0 && line.includes(condition)
      ? []
      : [`${id} (line ${trigger.coreLine}): ${condition}`];
  });
  assert.deepEqual(paraphrased, []);
});
