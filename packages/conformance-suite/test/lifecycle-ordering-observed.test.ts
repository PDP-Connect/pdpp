// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// AS-44 ordering cases. A reply that is not an authority decision must not count as one, an
// acknowledgement must be followed by the state it promises, and a failure the case already observed
// must not turn into Not verified because a later input is missing.

import assert from "node:assert/strict";
import { it } from "node:test";
import { LIFECYCLE_ORDERING_CASES } from "../src/tests/lifecycle-ordering.ts";
import {
  expectFail,
  json,
  lifecycleTarget,
  rewriteGrants,
  runWithWireEdit,
  unchanged,
} from "./fixtures/lifecycle-target.ts";

const scenario = (suffix: string) => {
  const found = LIFECYCLE_ORDERING_CASES.find(({ caseId }) => caseId.endsWith(`/${suffix}`));
  assert.ok(found, suffix);
  return found;
};
const WRITE = "pending-lifecycle-write-rechecks-ordered-authority";

it("passes the ordinary run of every ordering case", async () => {
  for (const testCase of LIFECYCLE_ORDERING_CASES) {
    // biome-ignore lint/performance/noAwaitInLoops: Each run opens and closes its own test service.
    const result = await runWithWireEdit(testCase, lifecycleTarget(), unchanged);
    assert.equal(result.outcome, "pass", `${testCase.caseId}: ${result.detail ?? ""}`);
  }
});

it("a temporary post-reopen lifecycle reply does not prove lost durable history", async () => {
  const probe = scenario("acknowledged-instruction-survives-disposable-service-reopen");
  for (const [unavailableRead, status] of [[1, 503], [2, 429]] as const) {
    let reopened = false;
    let reads = 0;
    const target = lifecycleTarget((fixture) => {
      const { restartFromDurableHistory } = fixture;
      assert.ok(restartFromDurableHistory);
      return {
        async restartFromDurableHistory(...args) {
          const receipt = await restartFromDurableHistory(...args);
          reopened = true;
          return receipt;
        },
      };
    });
    // biome-ignore lint/performance/noAwaitInLoops: each run owns its post-reopen reply override.
    const result = await runWithWireEdit(probe, target, ({ method }) => {
      if (!reopened || method !== "POST" || reads >= 2) return Promise.resolve(null);
      reads += 1;
      if (reads !== unavailableRead) return Promise.resolve(null);
      const error = status === 503 ? "temporarily_unavailable" : "rate_limit_exceeded";
      return Promise.resolve(json(status, { error }, { "Retry-After": "60" }));
    });
    assert.equal(reads, 2);
    assert.equal(result.outcome, "inconclusive", result.detail ?? "");
  }
});

for (const [label, reply] of [
  ["a bare 500", () => json(500, "")],
  ["a 503 with an empty body", () => json(503, "")],
  ["a 4xx with no error body", () => json(400, "")],
] as const) {
  it(`the pending write is not refused by ${label}`, async () => {
    let writes = 0;
    const result = await runWithWireEdit(scenario(WRITE), lifecycleTarget(), async (request, forward) => {
      if (!request.body.includes("pdpp_disposition=delete")) {
        return null;
      }
      writes += 1;
      if (writes !== 2) {
        return null;
      }
      await forward();
      return reply();
    });
    assert.equal(writes, 2);
    assert.notEqual(result.outcome, "pass", result.detail ?? "");
  });
}

const RETENTION = "compaction-preserves-unresolved-erasure-and-recovery-bindings";

it("history retention fails when an acknowledged erasure is not in effect", async () => {
  const result = await runWithWireEdit(
    scenario(RETENTION),
    lifecycleTarget(() => ({ ownerErase: () => Promise.resolve({ acknowledged: true }) })),
    unchanged
  );
  expectFail(result);
});

it("history retention fails when the retained report resurrects the grant", async () => {
  const result = await runWithWireEdit(scenario(RETENTION), lifecycleTarget(), async (request, forward) => {
    if (!request.body.includes("report=retained")) {
      return null;
    }
    return rewriteGrants(await forward(), (grant) => {
      grant.read_state = "active";
      grant.held_data = "permitted";
      Reflect.deleteProperty(grant, "erasure");
      Reflect.deleteProperty(grant, "ended_at");
    });
  });
  expectFail(result);
});

const FAULT = "terminal-currency-evidence-failure-prevents-acknowledgement";
it("history retention fails when the corrected report leaves the grant active with the old erasure fields", async () => {
  const result = await runWithWireEdit(scenario(RETENTION), lifecycleTarget(), async (request, forward) => {
    if (!request.body.includes("retained_until=unknown")) {
      return null;
    }
    return rewriteGrants(await forward(), (grant) => {
      grant.read_state = "active";
      grant.held_data = "permitted";
    });
  });
  expectFail(result);
});

it("fault-before-acknowledgement fails when the retry is acknowledged but the erasure never applies", async () => {
  const result = await runWithWireEdit(
    scenario(FAULT),
    lifecycleTarget((fixture) => {
      let calls = 0;
      return {
        ownerErase: (grantId, timing) => {
          calls += 1;
          return calls === 3 ? Promise.resolve({ acknowledged: true }) : fixture.ownerErase(grantId, timing);
        },
      };
    }),
    unchanged
  );
  expectFail(result);
});

const STALE = "D1-stale-replica-never-promotes-obsolete-advance-election";

for (const [label, headers] of [
  ["a zero retry-after", { "Retry-After": "0" }],
  ["a sane retry-after", { "Retry-After": "3600" }],
] as const) {
  it(`the stale replica fails when its 503 carries the obsolete erasure instruction (${label})`, async () => {
    let replicaReads = 0;
    const result = await runWithWireEdit(scenario(STALE), lifecycleTarget(), async (request, forward) => {
      if (!request.url.endsWith("/replica-lifecycle")) {
        return null;
      }
      replicaReads += 1;
      if (replicaReads !== 2) {
        return null;
      }
      await forward();
      return json(
        503,
        {
          error: "temporarily_unavailable",
          grants: [
            {
              read_state: "revoked",
              held_data: "erase",
              erasure: {
                instruction_id: "obsolete-instruction",
                accepted_at: "2000-01-01T00:00:00.000Z",
                effective_at: "2000-01-01T00:00:00.000Z",
                stop_use_by: "2000-01-03T00:00:00.000Z",
              },
            },
          ],
        },
        headers
      );
    });
    assert.equal(replicaReads, 2);
    expectFail(result);
  });
}
