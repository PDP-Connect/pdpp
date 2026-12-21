// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { declaredAbsentSurfaces, isTestAffordance, SURFACE_CLASSIFICATION } from "../src/harness/declared-surface-classification.ts";
import { assessPlan, buildAssessmentPlan } from "../src/report/plan.ts";
import { reason } from "../src/report/verdict.ts";
import { CORE_RECORDS } from "../src/requirements/records/index.ts";

test("every v3 slot has a classification, and a missing or unknown affordance cannot fail a product", () => {
  const schema = JSON.parse(readFileSync(new URL("../schema/adapter-declaration-3.schema.json", import.meta.url), "utf8"));
  for (const action of schema.$defs.slotAction.enum) assert.ok(Object.hasOwn(SURFACE_CLASSIFICATION, action), action);
  assert.ok(isTestAffordance("clients.client2"));
  assert.ok(isTestAffordance("otherClient"));
  assert.ok(!isTestAffordance("not-a-registered-binding"));
  assert.deepEqual(declaredAbsentSurfaces({ notOffered: [{ action: "lifecycle.disable-token", reason: "" }] }), []);
});

test("explicit product absence decides only its claimed duty, its dependency, or a Core condition", () => {
  const ids = ["7.21-15", "7.21-16", "7.5-1a"];
  const records = CORE_RECORDS.filter(({ id }) => ids.includes(id));
  assert.equal(records.length, 3);
  const assessed = (names: string[], roles: ("authorization-server" | "resource-server")[] = ["authorization-server"]) => {
    const absentSurfaces = declaredAbsentSurfaces({ notOffered: names.map((action) => ({ action, reason: "private fixture note" })) });
    const cases = records.map((requirement) => ({ caseId: `fixture/${requirement.id}`, requirement }));
    const plan = buildAssessmentPlan({ roles, records, cases, notTested: [], declarations: { absentSurfaces } });
    const results = plan.cases.map(({ caseId }) => ({
      caseId, outcome: "not-run" as const, reason: reason.control("otherClient", "The control needs a second fixture client."),
    }));
    const report = assessPlan({ subject: { id: "fixture", version: "1", limits: [] }, plan, results });
    return new Map(report.records.map((row) => [row.record.id, row]));
  };
  const all = assessed(["lifecycle.disable-token", "identities.grantor"]);
  const direct = all.get("7.21-15");
  assert.equal(direct?.state, "selected");
  assert.ok(direct?.state === "selected");
  assert.equal(direct.verdict, "fail");
  assert.match(direct.reasons[0]?.text ?? "", /notOffered.*1716/u);
  assert.doesNotMatch(direct.reasons[0]?.text ?? "", /private fixture note/u);
  const dependent = all.get("7.21-16");
  assert.ok(dependent?.state === "selected");
  assert.equal(dependent.verdict, "not-run");
  assert.equal(dependent.reasons[0]?.code, "blocked-by:7.21-15");
  assert.equal(all.get("7.5-1a")?.state, "not-applicable");
  for (const names of [[], ["clients.client2"]]) {
    for (const id of ["7.21-15", "7.5-1a"]) {
      const row = assessed(names).get(id);
      assert.ok(row?.state === "selected");
      assert.equal(row.verdict, "not-run");
      assert.equal(row.reasons[0]?.code, "control:otherClient");
    }
  }
  const otherRole = assessed(["lifecycle.disable-token"], ["resource-server"]).get("7.21-15");
  assert.ok(otherRole?.state === "not-applicable" && otherRole.basis.code === "role:authorization-server");
});
