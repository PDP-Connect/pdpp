// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { it } from "node:test";
import type { LifecycleFixture } from "../src/harness/lifecycle-deployment.ts";
import type { ConformanceCase } from "../src/harness/runner.ts";
import { LIFECYCLE_DURABILITY_CASES } from "../src/tests/lifecycle-durability.ts";
import { LIFECYCLE_ELECTION_CASES } from "../src/tests/lifecycle-election.ts";
import { LIFECYCLE_ERASURE_EVIDENCE_CASES } from "../src/tests/lifecycle-erasure-evidence.ts";
import { LIFECYCLE_ORDERING_CASES } from "../src/tests/lifecycle-ordering.ts";
import { LIFECYCLE_REVOCATION_CASES } from "../src/tests/lifecycle-revocation.ts";
import { realExpiry } from "../src/tests/lifecycle-real-expiry.ts";
import { json, lifecycleTarget, rewriteGrants, runWithWireEdit } from "./fixtures/lifecycle-target.ts";
import { legacyDetail, legacyOutcomeName } from "./legacy-outcome-kit.ts";

// The short grants these cases watch end on the real clock; the stand-in has no latency, so the waits stay short.
realExpiry.lifetimeMs = 3200;
realExpiry.marginMs = 600;

const find = (cases: readonly ConformanceCase[], suffix: string) => {
  const scenario = cases.find(({ caseId }) => caseId.endsWith(`/${suffix}`));
  assert.ok(scenario, suffix);
  return scenario;
};

const outage = () => json(503, { error: "temporarily_unavailable" });

it("keeps an unavailable received-stage report unverified", async () => {
  const scenario = find(LIFECYCLE_ERASURE_EVIDENCE_CASES, "D5-owner-stage-and-recorded-event-clocks");
  const result = await runWithWireEdit(scenario, lifecycleTarget(), (request, forward) =>
    request.url.endsWith("/lifecycle") && request.body.includes("report=received")
      ? Promise.resolve(outage())
      : forward()
  );
  assert.equal(legacyOutcomeName(result.outcome), "not-verified", legacyDetail(result));
});

it("keeps an unavailable restored election query unverified", async () => {
  const scenario = find(LIFECYCLE_ELECTION_CASES, "advance-election-survives-declared-restore-until-original-ending");
  let restored = false;
  const target = lifecycleTarget((fixture) => {
    const { restoreMain } = fixture;
    assert.ok(restoreMain);
    return {
      async restoreMain(snapshot) {
        await restoreMain(snapshot);
        restored = true;
      },
    };
  });
  const result = await runWithWireEdit(scenario, target, async (request, forward) =>
    restored && request.url.endsWith("/lifecycle") ? outage() : forward()
  );
  assert.equal(legacyOutcomeName(result.outcome), "not-verified", legacyDetail(result));
});

it("keeps a non-decision restored read unverified", async () => {
  const scenario = find(LIFECYCLE_ELECTION_CASES, "advance-election-survives-declared-restore-until-original-ending");
  let restored = false;
  const target = lifecycleTarget((fixture) => {
    const { restoreMain, read } = fixture;
    assert.ok(restoreMain && read);
    return {
      async restoreMain(snapshot) {
        await restoreMain(snapshot);
        restored = true;
      },
      read(token, surface) {
        return restored ? Promise.resolve(429) : read(token, surface);
      },
    };
  });
  const result = await runWithWireEdit(scenario, target, async (_request, forward) => forward());
  assert.equal(legacyOutcomeName(result.outcome), "not-verified", legacyDetail(result));
});

it("does not treat a redirect after compaction restore as a readable grant", async () => {
  const scenario = find(LIFECYCLE_ERASURE_EVIDENCE_CASES, "resolved-compaction-preserves-rollback-enforcement");
  let restored = false;
  const target = lifecycleTarget((fixture) => {
    const { restoreMain, readObservation } = fixture;
    assert.ok(restoreMain && readObservation);
    return {
      async restoreMain(snapshot) {
        await restoreMain(snapshot);
        restored = true;
      },
      readObservation(token) {
        return restored ? Promise.resolve({ status: 302, decodedDecision: false }) : readObservation(token);
      },
    };
  });
  const result = await runWithWireEdit(scenario, target, async (_request, forward) => forward());
  assert.equal(legacyOutcomeName(result.outcome), "not-verified", legacyDetail(result));
});

it("keeps an unavailable incomplete owner-disconnect request unverified", async () => {
  const scenario = find(LIFECYCLE_DURABILITY_CASES, "P1-owner-withdrawal-requires-each-disposition");
  const target = lifecycleTarget((fixture) => {
    const { ownerEnd } = fixture;
    assert.ok(ownerEnd);
    return {
      ownerEnd() {
        return Promise.resolve({ acknowledged: false, status: 503 });
      },
    };
  });
  const result = await runWithWireEdit(scenario, target, async (_request, forward) => forward());
  assert.equal(legacyOutcomeName(result.outcome), "not-verified", legacyDetail(result));
});

it("keeps an unavailable disabled-token lifecycle query unverified", async () => {
  const scenario = find(LIFECYCLE_DURABILITY_CASES, "D3-recovery-only-queries-and-writes-covered-grants");
  let disabled = false;
  const target = lifecycleTarget((fixture) => {
    const { disableToken } = fixture;
    assert.ok(disableToken);
    return {
      async disableToken(token) {
        await disableToken(token);
        disabled = true;
      },
    };
  });
  const result = await runWithWireEdit(scenario, target, async (request, forward) =>
    disabled && request.url.endsWith("/lifecycle") ? outage() : forward()
  );
  assert.equal(legacyOutcomeName(result.outcome), "not-verified", legacyDetail(result));
});

it("keeps an unavailable current-family disposition unverified", async () => {
  const scenario = find(LIFECYCLE_REVOCATION_CASES, "P4-current-family-token-records-owner-delete");
  const target = lifecycleTarget((fixture) => {
    const { revokeToken } = fixture;
    assert.ok(revokeToken);
    return {
      async revokeToken(...args) {
        await revokeToken(...args);
        return 503;
      },
    };
  });
  const result = await runWithWireEdit(scenario, target, async (_request, forward) => forward());
  assert.equal(legacyOutcomeName(result.outcome), "not-verified", legacyDetail(result));
});

it("keeps an unavailable post-compaction lifecycle query unverified", async () => {
  const scenario = find(LIFECYCLE_ORDERING_CASES, "compaction-preserves-unresolved-erasure-and-recovery-bindings");
  let compacted = false;
  const target = lifecycleTarget((fixture: LifecycleFixture) => {
    const { compactLifecycleHistory: compact } = fixture;
    assert.ok(compact);
    return {
      async compactLifecycleHistory() {
        await compact();
        compacted = true;
      },
    };
  });
  const result = await runWithWireEdit(scenario, target, async (request, forward) =>
    compacted && request.url.endsWith("/lifecycle") ? outage() : forward()
  );
  assert.equal(legacyOutcomeName(result.outcome), "not-verified", legacyDetail(result));
});

it("keeps a decoded active lifecycle contradiction when the later control query is unavailable", async () => {
  const scenario = find(LIFECYCLE_ORDERING_CASES, "compaction-preserves-unresolved-erasure-and-recovery-bindings");
  let compacted = false;
  let targetObserved = false;
  const target = lifecycleTarget((fixture) => {
    const { compactLifecycleHistory: compact } = fixture;
    assert.ok(compact);
    return {
      async compactLifecycleHistory() {
        await compact();
        compacted = true;
      },
    };
  });
  const result = await runWithWireEdit(scenario, target, async (request, forward) => {
    if (!(compacted && request.url.endsWith("/lifecycle"))) {
      return null;
    }
    if (!targetObserved) {
      targetObserved = true;
      return rewriteGrants(await forward(), (grant) => {
        grant.read_state = "active";
        grant.held_data = "permitted";
      });
    }
    return json(429, { error: "temporarily_unavailable" });
  });
  assert.equal(legacyOutcomeName(result.outcome), "fail", legacyDetail(result));
});

it("HTTP 501 after acknowledged current-family revocation is missing lifecycle evidence", async () => {
  const scenario = find(LIFECYCLE_REVOCATION_CASES, "P4-current-family-token-records-owner-delete");
  let conveyed = false;
  const target = lifecycleTarget((fixture) => {
    const { revokeToken } = fixture;
    assert.ok(revokeToken);
    return {
      async revokeToken(...args) {
        const status = await revokeToken(...args);
        conveyed = true;
        return status;
      },
    };
  });
  const result = await runWithWireEdit(scenario, target, async (request, forward) =>
    conveyed && request.url.endsWith("/lifecycle") ? json(501, {}) : forward()
  );
  assert.equal(legacyOutcomeName(result.outcome), "not-verified", legacyDetail(result));
});

it("missing introspection after takeover is not evidence that durable revocation changed", async () => {
  const scenario = find(LIFECYCLE_REVOCATION_CASES, "P4-family-delete-survives-takeover-and-reopen");
  const target = lifecycleTarget((fixture) => {
    const { freezeLifecycleReplica, introspect } = fixture;
    assert.ok(freezeLifecycleReplica && introspect);
    let replicaSeen = false;
    return {
      async freezeLifecycleReplica() {
        const replica = await freezeLifecycleReplica();
        replicaSeen = true;
        return replica;
      },
      introspect(token) {
        return replicaSeen ? Promise.resolve(undefined) : introspect(token);
      },
    };
  });
  const result = await runWithWireEdit(scenario, target, (_request, forward) => forward());
  assert.equal(legacyOutcomeName(result.outcome), "not-verified", legacyDetail(result));
});
