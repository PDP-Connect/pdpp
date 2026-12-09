// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { it } from "node:test";
import type { TargetAdapter } from "../src/harness/adapter.ts";
import { requestFieldOnWire, responseJsonOnWire } from "../src/harness/http.ts";
import { makeContext, runCase } from "../src/harness/runner.ts";
import { createLifecycleDeployment } from "../src/harness/standins/lifecycle-deployment.ts";
import type { ClauseCaseOutcome } from "../src/report/requirements.ts";
import { rollUpClauseResult } from "../src/report/requirements.ts";
import type { Evidence } from "../src/report/result.ts";
import { clauseById } from "../src/requirements/matrix.ts";
import { LIFECYCLE_ORDERING_CASES } from "../src/tests/lifecycle-ordering.ts";
import { LIFECYCLE_REVOCATION_CASES } from "../src/tests/lifecycle-revocation.ts";

const ERASE_STATE = /erase/u;

const RECEIPT: Evidence = {
  request: { method: "POST", url: "https://fixture.invalid/owner/grants/erasure", headers: {} },
  response: { status: 200, headers: {}, body: "owner-receipt-marker" },
};

// The controls that would show a terminal event recorded before it was acknowledged. A kit that supplies only a clean
// reopen supplies none of them.
const PRE_ACKNOWLEDGEMENT_CONTROLS = [
  "crashAfterRetainingRevocation",
  "failNextTerminalEvidenceWrite",
  "failNextChildWrite",
  "holdLifecycleRequest",
  "observeChildWriteInterruption",
  "captureMain",
  "restoreMain",
  "freezeLifecycleReplica",
] as const;

function target(withReceipt: boolean, withoutFaultControl = false, cleanReopenOnly = false): TargetAdapter {
  const base = createLifecycleDeployment();
  return {
    baseUrl: "https://fixture.invalid",
    targetId: "reopen-evidence",
    targetVersion: "1",
    roles: ["authorization-server"],
    capabilities: {
      blobs: false,
      incrementalSync: false,
      ownerTokens: false,
      refreshTokens: true,
      selfExport: false,
      separatedDeployment: false,
      singleUseGrants: true,
      views: false,
    },
    lifecycleDeployment: {
      ...base,
      open: async (time) => {
        const fixture = await base.open(time);
        if (fixture && withReceipt) {
          const erase = fixture.ownerErase.bind(fixture);
          fixture.ownerErase = async (id, timing) => ({ ...(await erase(id, timing)), evidence: [RECEIPT] });
        }
        if (fixture && cleanReopenOnly) {
          for (const control of PRE_ACKNOWLEDGEMENT_CONTROLS) {
            (fixture as unknown as Record<string, unknown>)[control] = undefined;
          }
        }
        if (fixture && withoutFaultControl) {
          fixture.failNextTerminalEvidenceWrite = undefined as never;
        }
        return fixture;
      },
    },
    issueGrant: () => Promise.resolve(null),
    ownerToken: () => Promise.resolve(null),
    revokeGrant: () => Promise.resolve(),
    setup: () => Promise.resolve({ streams: [] }),
    teardown: () => Promise.resolve(),
  };
}

const reopen = LIFECYCLE_ORDERING_CASES.find(({ caseId }) =>
  caseId.endsWith("/acknowledged-instruction-survives-disposable-service-reopen")
);

it("the clean-reopen pass cites the owner's receipt and the post-reopen read, not the unaffected control's read", async () => {
  assert.ok(reopen);
  const result = await runCase(reopen, makeContext(target(true), []));
  assert.equal(result.outcome, "pass");
  const cited = result.evidence ?? [];
  assert.ok(
    cited.some((item) => item === RECEIPT),
    "owner receipt is cited"
  );
  assert.equal(cited.length >= 2, true, "the post-reopen read is cited beside the receipt");
});

it("the clean-reopen pass is not credited to the durable-before-acknowledgement cases", async () => {
  assert.ok(reopen);
  const siblings = LIFECYCLE_ORDERING_CASES.filter(({ caseId }) =>
    caseId.endsWith("/terminal-currency-evidence-failure-prevents-acknowledgement")
  );
  assert.equal(siblings.length, 1);
  // The reopen alone leaves the ordering case, which needs a bounded write failure, not run.
  const ordering = await runCase(
    siblings[0] as NonNullable<(typeof siblings)[number]>,
    makeContext(target(false, true), [])
  );
  assert.notEqual(ordering.outcome, "pass");
});

it("the owner receipt and the post-reopen read are separate exchanges, and the read is the erased grant's", async () => {
  assert.ok(reopen);
  const erasedIds: string[] = [];
  const adapter = target(true);
  const open = adapter.lifecycleDeployment?.open;
  assert.ok(open);
  const recording: TargetAdapter = {
    ...adapter,
    lifecycleDeployment: {
      ...adapter.lifecycleDeployment,
      open: async (time) => {
        const fixture = await open(time);
        if (fixture) {
          const erase = fixture.ownerErase.bind(fixture);
          fixture.ownerErase = (id, timing) => {
            erasedIds.push(id);
            return erase(id, timing);
          };
        }
        return fixture;
      },
    } as NonNullable<TargetAdapter["lifecycleDeployment"]>,
  };
  const result = await runCase(reopen, makeContext(recording, []));
  assert.equal(result.outcome, "pass");
  const [receipt, ...reads] = result.evidence ?? [];
  assert.equal(receipt, RECEIPT, "the receipt is the exchange the owner's operation returned, attached unchanged");
  assert.equal(reads.length, 1, "exactly one post-reopen read is cited");
  assert.notEqual(reads[0], RECEIPT);
  assert.equal(erasedIds.length, 1);
  // The cited read is a lifecycle query for the erased grant, and it shows the erasure still in force after the reopen.
  assert.equal(requestFieldOnWire(reads[0] as Evidence, "grant_id"), erasedIds[0]);
  assert.match(JSON.stringify(responseJsonOnWire(reads[0] as Evidence)), ERASE_STATE);
});

it("a clean reopen with every pre-acknowledgement control absent leaves 7.23-3 and 7.18-1 not run", async () => {
  const context = makeContext(target(true, false, true), []);
  const mapped = [...LIFECYCLE_ORDERING_CASES, ...LIFECYCLE_REVOCATION_CASES];
  for (const clauseId of ["7.23-3", "7.18-1"]) {
    const clause = clauseById(clauseId);
    assert.ok(clause, clauseId);
    const cases: ClauseCaseOutcome[] = [];
    for (const caseId of clause.caseIds) {
      const found = mapped.find((candidate) => candidate.caseId === caseId);
      assert.ok(found, `${clauseId} names ${caseId}`);
      // biome-ignore lint/performance/noAwaitInLoops: the cases share one fixture and run in order
      const result = await runCase(found, context);
      cases.push({ caseId, outcome: result.outcome, ...(result.reason && { reason: result.reason }) });
    }
    // The reopen case is among the clause's cases and passes; the ordering cases do not decide without their controls.
    assert.equal(cases.find(({ caseId }) => caseId?.endsWith("survives-disposable-service-reopen"))?.outcome, "pass");
    const rolled = rollUpClauseResult({ cases, clauseId, level: clause.level, observable: clause.observable });
    assert.equal(rolled.result, "not-run", `${clauseId} is not credited by the clean reopen`);
  }
});
