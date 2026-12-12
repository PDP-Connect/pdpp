// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import test from "node:test";
import type { ResourcesFamily } from "../src/harness/families/resources.ts";
import { buildAssessmentPlan } from "../src/report/plan.ts";
import { CORE_RECORDS } from "../src/requirements/records/index.ts";
import { assessFamiliesObserved } from "../src/suite.ts";
import { registeredFamilyCases } from "../src/tests/family-registry.ts";
import { APPEND_ONLY_CONFLICT_CASE } from "../src/tests/resource-family-append-only-conflict.ts";
import { legacyOutcomeName } from "./legacy-outcome-kit.ts";

const exchange = (method: string, status: number, body = "{}", sent?: unknown) => ({
  request: { method, url: "https://fixture.invalid/observed", headers: {} },
  response: { status, headers: {}, body },
  ...(sent === undefined
    ? {}
    : {
        wire: {
          request: { body: JSON.stringify(sent), headers: {}, target: "/observed" },
          response: { body, headers: {} },
        },
      }),
});

type Fault = "producer" | "owner" | "untied" | "unbound" | "booleans";
const FIXTURE_VALUES = /sample|original|replacement/u;
const KEY = "k-0001";
const INSTANCE = "instance-a";
const FIRST = { id: KEY, label: "original-value" };
const DIFFERING = { id: KEY, label: "replacement-0001" };
const MARK = "append_only_conflict";
const read = (url: string, body: string) => ({
  request: { method: "GET", url, headers: {} },
  response: { status: 200, headers: {}, body },
});

/**
 * The test double serves its own synthetic producer decision and owner display state, with the captures the suite
 * decodes: the differing write as sent, the producer's answer, and the owner's reads before and after the write.
 */
function fixture(fault?: Fault): ResourcesFamily {
  return {
    observeAppendOnlyConflict() {
      const ownerSurface = new Set<string>();
      const store = new Map([[KEY, FIRST]]);
      const ownerBefore = ownerSurface.has(KEY);
      const shownBefore = [
        read("https://fixture.invalid/records", JSON.stringify([{ key: KEY, data: store.get(KEY) }])),
      ];
      const conflict = store.has(KEY) && JSON.stringify(store.get(KEY)) !== JSON.stringify(DIFFERING);
      if (conflict && fault !== "owner") {
        ownerSurface.add(KEY);
      }
      const after = JSON.stringify([
        { key: KEY, data: store.get(KEY), ...(ownerSurface.has(KEY) ? { flag: MARK } : {}) },
      ]);
      const shownAfter = [read("https://fixture.invalid/records", fault === "unbound" ? "[]" : after)];
      const sent = [{ key: KEY, instance: INSTANCE, data: fault === "untied" ? FIRST : DIFFERING }];
      return Promise.resolve({
        producerReportedConflict: conflict && fault !== "producer",
        ownerBefore,
        ownerAfter: ownerSurface.has(KEY),
        exchanges: {
          producer: exchange(
            "POST",
            200,
            JSON.stringify({ results: [{ outcome: "unchanged", ...(fault === "producer" ? {} : { flag: MARK }) }] }),
            fault === "booleans" ? undefined : sent
          ),
          ownerBefore: exchange("GET", 200),
          ownerAfter: exchange("GET", 200),
          ...(fault === "booleans" ? {} : { ownerReadsBefore: shownBefore, ownerReadsAfter: shownAfter }),
        },
        ...(fault === "booleans"
          ? {}
          : { fixture: { instanceId: INSTANCE, key: KEY, first: FIRST, differing: DIFFERING } }),
        conflictMarks: [MARK],
      });
    },
  } as ResourcesFamily;
}

async function outcomes(adapter: ResourcesFamily) {
  const result = await APPEND_ONLY_CONFLICT_CASE.run(adapter);
  assert.ok("byRecord" in result);
  return result.byRecord;
}

test("append-only conflict judges producer and owner separately, with shape-only evidence", async () => {
  for (const [fault, expected] of [
    [undefined, ["pass", "pass"]],
    ["producer", ["fail", "pass"]],
    ["owner", ["pass", "fail"]],
  ] as const) {
    // biome-ignore lint/performance/noAwaitInLoops: each isolated fault gets an independent fixture.
    const result = await outcomes(fixture(fault));
    assert.deepEqual([result["4.2-2a"]?.outcome, result["4.2-2b"]?.outcome], expected, String(fault));
    assert.doesNotMatch(JSON.stringify(result), FIXTURE_VALUES);
  }
  const missing = await outcomes({} as ResourcesFamily);
  assert.equal(legacyOutcomeName(missing["4.2-2a"]?.outcome), "not-verified");
  assert.equal(legacyOutcomeName(missing["4.2-2b"]?.outcome), "not-verified");
});

test("the adapter's booleans alone decide neither append-only conflict check", async () => {
  // Captures without the sent write, the fixture or the owner's reads: the suite has nothing of its own to decode.
  const result = await outcomes(fixture("booleans"));
  assert.equal(legacyOutcomeName(result["4.2-2a"]?.outcome), "not-verified");
  assert.equal(legacyOutcomeName(result["4.2-2b"]?.outcome), "not-verified");
});

test("a producer answer to a write that is not the same-key write with different data decides nothing", async () => {
  const result = await outcomes(fixture("untied"));
  assert.equal(legacyOutcomeName(result["4.2-2a"]?.outcome), "not-verified");
});

test("owner reads after the write that do not show the fixture record decide nothing", async () => {
  const result = await outcomes(fixture("unbound"));
  assert.equal(legacyOutcomeName(result["4.2-2b"]?.outcome), "not-verified");
});

test("the conflict case judges only the two conflict records, never the duplicate's storage", async () => {
  // A product that reports the conflict but replaced the stored record still passes 4.2-2a here: storage invariance is
  // 4.2-1a and 4.2-1b, which this case neither reads nor claims.
  const result = await outcomes(fixture());
  assert.deepEqual(Object.keys(result).sort(), ["4.2-2a", "4.2-2b"]);
  assert.deepEqual(APPEND_ONLY_CONFLICT_CASE.requirements.map(({ id }) => id).sort(), ["4.2-2a", "4.2-2b"]);
});

test("only the receiving resource server gets the two append-only conflict checks", () => {
  const records = CORE_RECORDS.filter((record) => ["4.2-2a", "4.2-2b"].includes(record.id));
  const cases = registeredFamilyCases().filter((item) => records.some((record) => record.id === item.requirement.id));
  const producer = buildAssessmentPlan({
    roles: ["collection-runtime"],
    artifacts: ["collection-runtime"],
    records,
    cases,
    notTested: [],
  });
  assert.deepEqual(producer.entries, []);
  assert.deepEqual(producer.outOfScope, records);

  const receiver = buildAssessmentPlan({ roles: ["resource-server"], records, cases, notTested: [] });
  assert.deepEqual(
    receiver.entries.map(({ record }) => record.id),
    ["4.2-2a", "4.2-2b"]
  );
  for (const entry of receiver.entries) {
    assert.ok(entry.kind === "cases");
    assert.deepEqual(
      entry.cases.map((item) => item.caseId),
      [`${APPEND_ONLY_CONFLICT_CASE.caseId}@${entry.record.id}`]
    );
  }
});

test("a read-only resource server still owes append-only storage evidence, with conflict reporting out of scope", async () => {
  const assess = (names: readonly string[]) =>
    assessFamiliesObserved(
      {
        targetId: "resource-fixture",
        targetVersion: "1",
        families: {
          resources: {
            ...fixture(),
            kind: "resources",
            limits: [],
            observeAppendOnlyConflict: () => Promise.resolve(null),
            profileWriteInterfaces: { names, source: "Complete resource fixture interface declaration" },
          },
        },
      },
      ["resource-server"],
      {
        group: {
          family: new Set([APPEND_ONLY_CONFLICT_CASE.caseId]),
          legacy: new Set([
            "4.2-1/append-only-retry-preserves-record-and-history",
            "4.2-2/conflicting-append-only-write-reports-producer-conflict",
          ]),
        },
      }
    );
  const { assessment: readOnly } = await assess([]);
  const { assessment: writable } = await assess(["Profile record ingest"]);
  for (const report of [readOnly, writable]) {
    for (const id of ["4.2-1a", "4.2-1b"]) {
      const storage = report.records.find(({ record }) => record.id === id);
      assert.equal(storage?.state, "selected", id);
    }
  }
  for (const id of ["4.2-2a", "4.2-2b"]) {
    const absent = readOnly.records.find(({ record }) => record.id === id);
    assert.equal(absent?.state, "not-applicable", id);
    assert.equal(absent.basis.code, "capability:core-274");
    const present = writable.records.find(({ record }) => record.id === id);
    assert.equal(present?.state, "selected", id);
    assert.equal(present.verdict, "not-run");
  }
});

test("append-only attestation booleans cannot decide producer or owner evidence", async () => {
  const noCaptures = await outcomes({
    observeAppendOnlyConflict: async () => ({ producerReportedConflict: true, ownerBefore: false, ownerAfter: true }),
  } as ResourcesFamily);
  assert.equal(legacyOutcomeName(noCaptures["4.2-2a"]?.outcome), "not-verified");
  assert.equal(legacyOutcomeName(noCaptures["4.2-2b"]?.outcome), "not-verified");
});
