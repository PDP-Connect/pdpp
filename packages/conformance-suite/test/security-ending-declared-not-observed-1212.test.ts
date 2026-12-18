// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Core 2777: the AS MAY end a grant for a security reason. A deployment's captured security-ending document is its own
// declaration: no request starts or refuses a security ending, so the run observes nothing about it. The four records
// that follow such an ending (P7-1, P7-2, P7-3; AS-46a) are Not run with that reason, never Not applicable
// shown by an observation the run did not make. A declaration the run contradicts still fails, and a declared
// supported ending still runs the case. 7.15-4 and 7.15-4b (Core 1572) follow any ending the owner did not ask for, so
// no declaration about the security reason reaches their cases.

import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import type { TokenLifecycleFamily } from "../src/harness/families/tokens.ts";
import { makeContext, runCase, runFamilyAssertions } from "../src/harness/runner.ts";
import { LIFECYCLE_DURABILITY_CASES } from "../src/tests/lifecycle-durability.ts";
import { OWNER_ENDING_CASES } from "../src/tests/owner-lifecycle-ending.ts";
import { lifecycleTarget } from "./fixtures/lifecycle-target.ts";

const captured = (supported: boolean, observedSupported: boolean) => {
  const document = JSON.stringify({ "security-ending": observedSupported });
  return {
    supported,
    observedSupported,
    kind: "role-manifest" as const,
    source: "Assessed deployment manifest",
    sha256: createHash("sha256").update(document, "utf8").digest("hex"),
    document,
  };
};

const notRunForSecurityEnding = (id: string, outcome: { outcome: string; reason?: { code: string; text: string } }) => {
  assert.equal(outcome.outcome, "not-run", `${id}: ${JSON.stringify(outcome)}`);
  assert.equal(outcome.reason?.code, "input:capability:security-ending", id);
  assert.match(outcome.reason?.text ?? "", /declar/u, id);
};

test("P7-1 family: a declared-absent security ending leaves its three records Not run, never Not applicable", async () => {
  const probes = [
    { probe: OWNER_ENDING_CASES.find(({ caseId }) => caseId.startsWith("P7-1/")), ids: ["P7-1", "P7-2", "P7-3"] },
  ];
  let opened = 0;
  const family = {
    kind: "tokens",
    openOwnerLifecycle() {
      opened++;
      throw new Error("Disposable fixture not included in this unit test");
    },
  } as unknown as TokenLifecycleFamily;
  for (const { probe, ids } of probes) {
    assert.ok(probe);
    const outcomes = (securityEnding: ReturnType<typeof captured>) =>
      runFamilyAssertions(probe, { families: { tokens: family }, applicability: { securityEnding } });
    const absent = await outcomes(captured(false, false));
    for (const id of ids) {
      // A case that cites one record names its assertion by the case id alone.
      const named = ({ caseId }: { caseId: string }): boolean => (ids.length === 1 ? caseId === probe.caseId : caseId.endsWith(`@${id}`));
      const outcome: unknown = absent.find(named);
      assert.ok(outcome, id);
      notRunForSecurityEnding(id, outcome as never);
    }
    const contradicted = await outcomes(captured(false, true));
    assert.equal(
      contradicted.find(({ caseId }) => (ids.length === 1 ? caseId === probe.caseId : caseId.endsWith(`@${ids[0]}`)))?.outcome,
      "fail"
    );
    assert.equal(opened, 0);
    await outcomes(captured(true, true));
    assert.equal(opened, 1);
    opened = 0;
  }
});

test("AS-46 P7: a declared-absent security ending leaves AS-46a Not run, never Not applicable", async () => {
  const cases = [{ suffix: "/P7-security-revocation-offers-later-disposition", id: "AS-46a" }];
  for (const { suffix, id } of cases) {
    const scenario = LIFECYCLE_DURABILITY_CASES.find(({ caseId }) => caseId.endsWith(suffix));
    assert.ok(scenario, suffix);
    const run = (securityEnding: ReturnType<typeof captured>) =>
      runCase(scenario, makeContext({ ...lifecycleTarget(() => ({})), applicability: { securityEnding } }, []));
    const result = (await run(captured(false, false))) as unknown as {
      byRecord?: Record<string, { outcome: string; reason?: { code: string; text: string } }>;
    };
    assert.deepEqual(Object.keys(result.byRecord ?? {}), [id], `${suffix} cites only ${id}`);
    const outcome = result.byRecord?.[id];
    assert.ok(outcome, `${id}: ${JSON.stringify(result)}`);
    notRunForSecurityEnding(id, outcome);
  }
  const first = LIFECYCLE_DURABILITY_CASES.find(({ caseId }) => caseId.endsWith(cases[0]!.suffix));
  assert.ok(first);
  const contradicted = (await runCase(
    first,
    makeContext({ ...lifecycleTarget(() => ({})), applicability: { securityEnding: captured(false, true) } }, [])
  )) as unknown as { byRecord?: Record<string, { outcome: string }> };
  assert.equal(contradicted.byRecord?.["AS-46a"]?.outcome, "fail");
});

test("7.15-4 and 7.15-4b are not conditioned on the security ending: a declared absence never reaches their cases", async () => {
  const ending = LIFECYCLE_DURABILITY_CASES.find(({ caseId }) =>
    caseId.endsWith("/P7-ending-not-asked-for-shows-reason-and-offers-disposition")
  );
  assert.ok(ending);
  const result = (await runCase(
    ending,
    makeContext({ ...lifecycleTarget(() => ({})), applicability: { securityEnding: captured(false, false) } }, [])
  )) as unknown as { byRecord?: Record<string, { outcome: string; reason?: { code: string } }> };
  assert.deepEqual(Object.keys(result.byRecord ?? {}), ["7.15-4"]);
  assert.notEqual(result.byRecord?.["7.15-4"]?.reason?.code, "input:capability:security-ending");
  assert.equal(result.byRecord?.["7.15-4"]?.outcome, "pass");

  const family = OWNER_ENDING_CASES.find(({ caseId }) => caseId.startsWith("7.15-4b/"));
  assert.ok(family);
  let opened = 0;
  const tokens = {
    kind: "tokens",
    openOwnerLifecycle() {
      opened++;
      throw new Error("Disposable fixture not included in this unit test");
    },
  } as unknown as TokenLifecycleFamily;
  const outcomes = await runFamilyAssertions(family, {
    families: { tokens },
    applicability: { securityEnding: captured(false, false) },
  });
  assert.equal(opened, 1, "the case opens the product instead of stopping on the security-ending declaration");
  for (const outcome of outcomes) {
    assert.notEqual(
      (outcome as { reason?: { code: string } }).reason?.code,
      "input:capability:security-ending"
    );
  }
});
