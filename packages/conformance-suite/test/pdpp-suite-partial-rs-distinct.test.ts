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

const exchange = (method: string, status: number) => ({
  request: { method, url: "https://fixture.invalid/observed", headers: {} },
  response: { status, headers: {}, body: "{}" },
});

type Fault = "producer" | "owner";
const FIXTURE_VALUES = /sample|original|replacement/u;
/** The test double serves its own synthetic producer decision and independent owner display state. */
function fixture(fault?: Fault): ResourcesFamily {
  return {
    observeAppendOnlyConflict() {
      const ownerSurface = new Set<string>();
      const store = new Map([["sample", "original"]]);
      const ownerBefore = ownerSurface.has("sample");
      const conflict = store.has("sample") && store.get("sample") !== "replacement";
      if (conflict && fault !== "owner") {
        ownerSurface.add("sample");
      }
      return Promise.resolve({
        producerReportedConflict: conflict && fault !== "producer",
        ownerBefore,
        ownerAfter: ownerSurface.has("sample"),
        exchanges: {
          producer: exchange("POST", fault === "producer" ? 200 : 409),
          ownerBefore: exchange("GET", 200),
          ownerAfter: exchange("GET", 200),
        },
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
    assert.deepEqual([result["4.2-2a"]?.outcome, result["4.2-2b"]?.outcome], expected);
    assert.doesNotMatch(JSON.stringify(result), FIXTURE_VALUES);
  }
  const missing = await outcomes({} as ResourcesFamily);
  assert.equal(legacyOutcomeName(missing["4.2-2a"]?.outcome), "not-verified");
  assert.equal(legacyOutcomeName(missing["4.2-2b"]?.outcome), "not-verified");
  const noOwner = await outcomes({
    observeAppendOnlyConflict: async () => ({
      producerReportedConflict: false,
      ownerBefore: false,
      ownerAfter: null,
      exchanges: { producer: exchange("POST", 200) },
    }),
  } as ResourcesFamily);
  assert.equal(noOwner["4.2-2a"]?.outcome, "fail");
  assert.equal(legacyOutcomeName(noOwner["4.2-2b"]?.outcome), "not-verified");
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
