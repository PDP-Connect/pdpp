// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// RS-18's Not applicable on the Core 2376 expiry records (8.15-7, 8.15-8, 8.15-9) rests on what the case observed: the
// authorized blob read answered 200 with the bytes and no redirect, so no signed URL exists whose expiry 2376 bounds.
// Each 2376 record takes its own per-record verdict under its own Core condition; the case's 2597 verdict ("a
// redirect's signed URL") is a parent condition and never settles a 2376 record by observation. A declaration that
// agrees with the observation does not replace it.

import assert from "node:assert/strict";
import { test } from "node:test";

import type { TargetAdapter } from "../src/harness/adapter.ts";
import type { CaseVerdict } from "../src/harness/runner.ts";
import { assessPlan, buildAssessmentPlan, legacyAssertionResults } from "../src/report/plan.ts";
import type { CaseResult } from "../src/report/result.ts";
import { requirementRecord } from "../src/requirements/records/index.ts";
import { SIGNED_BLOB_EXPIRY_CASES } from "../src/tests/signed-blob-expiry.ts";
import { behind } from "./fixtures/resource-front.ts";

const KINDS = {
  cache: ["RS-18c", "8.15-7"],
  introspection: ["RS-18c", "8.15-8"],
  token: ["RS-18d", "8.15-9"],
  grant: ["RS-18d", "8.15-9"],
} as const;
const RECORDS = ["RS-18c", "RS-18d", "8.15-7", "8.15-8", "8.15-9"].map(requirementRecord);
const subject = { id: "rs", version: "1", limits: [] };
const suite = { name: "fixture suite", version: "1", dirty: false, revision: "a".repeat(40) };
const DIRECT = /answered 200 with the blob bytes and no Location header/u;

const conditionOf = (id: string) => {
  const { trigger } = requirementRecord(id);
  assert.ok(trigger.kind !== "unconditional");
  return { coreLine: trigger.coreLine, condition: trigger.condition };
};

// The 2376 records' own conditions, as a target would declare them absent (configuration, not observation).
const declarations = {
  inapplicable: ["8.15-7", "8.15-8", "8.15-9"].map((recordId) => ({
    recordId,
    condition: conditionOf(recordId),
    evidence: [{ source: "the maker's declaration", observation: "The target delivers blobs directly." }] as const,
  })),
};

async function directVerdicts(): Promise<Record<string, CaseVerdict>> {
  const out: Record<string, CaseVerdict> = {};
  await behind({}, async (family) => {
    const adapter = { capabilities: { blobs: true }, families: { resources: family } } as unknown as TargetAdapter;
    for (const selected of SIGNED_BLOB_EXPIRY_CASES) {
      // biome-ignore lint/performance/noAwaitInLoops: each case reads the blob on its own.
      out[selected.caseId] = (await selected.run({
        adapter,
        streams: [],
        streamWith: () => undefined,
        path: (value: string) => value,
        wellKnownPath: () => "",
      } as Parameters<typeof selected.run>[0])) as CaseVerdict;
    }
  });
  return out;
}

function rows(verdicts: Record<string, CaseVerdict>, withDeclarations: boolean) {
  const plan = buildAssessmentPlan({
    roles: ["resource-server"],
    cases: [],
    records: RECORDS,
    ...(withDeclarations && { declarations }),
  });
  const results = Object.entries(verdicts).map(
    ([caseId, verdict]) => ({ caseId, assertion: caseId, ...verdict }) as unknown as CaseResult
  );
  const report = assessPlan({ subject, plan, results: legacyAssertionResults(plan, results), suite });
  return { plan, report };
}

const shownBy = (row: unknown) =>
  row &&
  typeof row === "object" &&
  "basis" in row &&
  row.basis &&
  typeof row.basis === "object" &&
  "shownBy" in row.basis
    ? row.basis.shownBy
    : undefined;

test("fixed: a direct 200 gives each 2376 record its own observed Not applicable, under its own condition", async () => {
  const verdicts = await directVerdicts();
  for (const [kind, ids] of Object.entries(KINDS)) {
    const verdict = verdicts[`RS-18/loopback-signed-url-expires-by-${kind}-deadline`];
    for (const id of ids) {
      const own = verdict?.byRecord?.[id];
      assert.equal(own?.outcome, "not-applicable", `${kind} ${id}: ${JSON.stringify(verdict)}`);
      assert.deepEqual(own.applicability?.condition, conditionOf(id), `${kind} ${id}`);
      assert.match(own.applicability?.evidence?.[0]?.observation ?? "", DIRECT, `${kind} ${id}: observed first`);
    }
  }
  const { report } = rows(verdicts, false);
  for (const id of ["8.15-7", "8.15-8", "8.15-9"]) {
    const row = report.records.find(({ record }) => record.id === id);
    assert.equal(row?.state, "not-applicable", `${id}: ${JSON.stringify(row)}`);
    assert.equal(shownBy(row), "observation", `${id}: ${JSON.stringify(row)}`);
  }
});

test("agree: a declaration that agrees with the observation leaves each 2376 record shown by observation", async () => {
  const { report } = rows(await directVerdicts(), true);
  for (const id of ["8.15-7", "8.15-8", "8.15-9"]) {
    const row = report.records.find(({ record }) => record.id === id);
    assert.equal(row?.state, "not-applicable", `${id}: ${JSON.stringify(row)}`);
    assert.equal(shownBy(row), "observation", `${id}: ${JSON.stringify(row)}`);
  }
});

test("parent: a Not applicable under the 2597 parent condition alone is a suite error on a 2376 record, never an observation", () => {
  const parent: CaseVerdict = {
    outcome: "not-applicable",
    detail: "Core 2597: the authorized blob read answered HTTP 200 with the bytes and no redirect.",
    applicability: {
      condition: conditionOf("RS-18c"),
      evidence: [
        {
          source: "/blobs/x",
          observation: "An authorized blob GET answered 200 with the blob bytes and no Location header.",
        },
      ],
    },
  };
  const verdicts = Object.fromEntries(
    Object.keys(KINDS).map((kind) => [
      `RS-18/loopback-signed-url-expires-by-${kind}-deadline`,
      { ...parent, byRecord: { [KINDS[kind as keyof typeof KINDS][0]]: parent } },
    ])
  );
  for (const declared of [false, true]) {
    const { report } = rows(verdicts, declared);
    for (const id of ["8.15-7", "8.15-8", "8.15-9"]) {
      const row = report.records.find(({ record }) => record.id === id);
      assert.notEqual(shownBy(row), "observation", `${id} declared=${declared}: ${JSON.stringify(row)}`);
      const assertion = [...(report.required ?? []), ...(report.should ?? []), ...(report.may ?? [])].find((item) =>
        item.caseId.endsWith(`@${id}`)
      );
      assert.ok(
        assertion?.outcome === "error" && assertion.reason?.code === "suite-error",
        `${id} declared=${declared}: ${JSON.stringify(assertion)}`
      );
    }
  }
});
