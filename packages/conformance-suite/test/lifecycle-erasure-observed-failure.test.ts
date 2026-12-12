// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

/** biome-ignore-all lint/suspicious/useAwait: The deterministic fixture implements async adapter contracts. */

// An observed erasure failure is not discarded for a missing second capture, and a refusal or "no leak"
// control counts only on the decoded decision it needs.

import assert from "node:assert/strict";
import { it } from "node:test";
import type { TargetAdapter } from "../src/harness/adapter.ts";
import type { LifecycleFixture } from "../src/harness/lifecycle-deployment.ts";
import { makeContext, runCase } from "../src/harness/runner.ts";
import { createLifecycleDeployment } from "../src/harness/standins/lifecycle-deployment.ts";
import { LIFECYCLE_ERASURE_EVIDENCE_CASES } from "../src/tests/lifecycle-erasure-evidence.ts";
import { legacyDetail, legacyOutcomeName } from "./legacy-outcome-kit.ts";

const target = (patch: (fixture: LifecycleFixture) => Partial<LifecycleFixture>): TargetAdapter => {
  const deployment = createLifecycleDeployment();
  return {
    baseUrl: "https://fixture.invalid",
    targetId: "lifecycle-proof",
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
      ...deployment,
      async open(now) {
        const fixture = await deployment.open(now);
        return fixture && { ...fixture, ...patch(fixture) };
      },
    },
    issueGrant: () => Promise.resolve(null),
    ownerToken: () => Promise.resolve(null),
    revokeGrant: () => Promise.resolve(),
    setup: () => Promise.resolve({ streams: [] }),
    teardown: () => Promise.resolve(),
  };
};

async function outcome(suffix: string, adapter: TargetAdapter) {
  const scenario = LIFECYCLE_ERASURE_EVIDENCE_CASES.find(({ caseId }) => caseId.endsWith(`/${suffix}`));
  assert.ok(scenario, suffix);
  return runCase(scenario, makeContext(adapter, []));
}

const NOTICES = "owner-delete-displays-scope-delivery-and-outage-terms";
const COMPACTION = "resolved-compaction-preserves-rollback-enforcement";
const TERMINAL = "terminal-record-omits-deleted-source-value";

it("a structured delete notice the adapter built, with no captured delete words, is not run rather than passed", async () => {
  const result = await outcome(
    NOTICES,
    target((fixture) => {
      const evidence = fixture.erasureEvidence;
      assert.ok(evidence?.ownerNotice);
      const { ownerDeleteProse: _words, ...rest } = evidence;
      return { erasureEvidence: rest };
    })
  );
  assert.equal(legacyOutcomeName(result.outcome), "not-verified", legacyDetail(result));
  assert.match(legacyDetail(result), /structured notice the adapter built/u);
});

it("a structured notice that looks right does not rescue delete words that omit the scope", async () => {
  const result = await outcome(
    NOTICES,
    target((fixture) => {
      const evidence = fixture.erasureEvidence;
      assert.ok(evidence?.ownerNotice && evidence.ownerDeleteProse);
      const { ownerDeleteProse } = evidence;
      return {
        erasureEvidence: {
          ...evidence,
          async ownerDeleteProse(grantId) {
            const served = await ownerDeleteProse(grantId);
            return served && { ...served, statements: served.statements.filter((line) => !line.includes("covers all data")) };
          },
        },
      };
    })
  );
  assert.equal(legacyOutcomeName(result.outcome), "fail", legacyDetail(result));
});

const PROSE = [
  "The app must stop using covered data as soon as practicable after it receives this request.",
  "The request covers all data the app received under this grant, and copies held for it.",
  "The app learns of this request only when it gets an answer from your server. While the app runs, it tries daily, but a try is not a received request, and there is no maximum delivery delay.",
  "If your server never answers again, the app may keep using the data until its retention limit.",
  "Data acquired independently under another grant, and legally required copies, may remain.",
  "These are duties of a conforming app, not proof of remote deletion.",
];
const proseTarget = (statements: (retentionCeiling: boolean) => readonly string[]) =>
  target((fixture) => {
    assert.ok(fixture.erasureEvidence);
    const { ownerNotice: _unused, ...evidence } = fixture.erasureEvidence;
    let calls = 0;
    return {
      erasureEvidence: {
        ...evidence,
        async ownerDeleteProse(grantId) {
          calls += 1;
          return { grantId, statements: statements(calls === 1) };
        },
      },
    };
  });
const unlimited = (lines: readonly string[]) =>
  lines.map((line) => line.replace("until its retention limit", "with no time limit, because it stated none"));

it("a delete surface that states every required term passes", async () => {
  const result = await outcome(NOTICES, proseTarget((finite) => (finite ? PROSE : unlimited(PROSE))));
  assert.equal(legacyOutcomeName(result.outcome), "pass", legacyDetail(result));
});

it("a wrong delete surface fails even when the paired grant's capture is missing", async () => {
  const noScope = PROSE.filter((line) => !line.includes("covers all data"));
  for (const finiteWrong of [true, false]) {
    const result = await outcome(
      NOTICES,
      target((fixture) => {
        assert.ok(fixture.erasureEvidence);
        const { ownerNotice: _unused, ...evidence } = fixture.erasureEvidence;
        let calls = 0;
        return {
          erasureEvidence: {
            ...evidence,
            async ownerDeleteProse(grantId) {
              calls += 1;
              const finite = calls === 1;
              return finite === finiteWrong ? { grantId, statements: finite ? noScope : unlimited(noScope) } : null;
            },
          },
        };
      })
    );
    assert.equal(legacyOutcomeName(result.outcome), "fail", legacyDetail(result));
  }
});

it("a delete surface that says daily about something other than the running app's attempts fails", async () => {
  const lines = (finite: boolean) =>
    (finite ? PROSE : unlimited(PROSE)).map((line) =>
      line.startsWith("The app learns")
        ? "The app learns of this request only when it gets an answer from your server. Billing is reconciled daily, and a try is not a received request, and there is no maximum delivery delay."
        : line
    );
  const result = await outcome(NOTICES, proseTarget((finite) => lines(finite)));
  assert.equal(legacyOutcomeName(result.outcome), "fail", legacyDetail(result));
  assert.match(legacyDetail(result), /daily attempts/u);
});

it("a delete surface that leaves out a required statement fails, as the Core MUST is not met", async () => {
  const result = await outcome(
    NOTICES,
    proseTarget((finite) => (finite ? PROSE : unlimited(PROSE)).filter((line) => !line.includes("not proof of")))
  );
  assert.equal(legacyOutcomeName(result.outcome), "fail", legacyDetail(result));
});

it("compaction restore does not pass when every read after the restore is a 503 outage", async () => {
  const result = await outcome(
    COMPACTION,
    target((fixture) => {
      const { readObservation } = fixture;
      assert.ok(readObservation);
      let calls = 0;
      return {
        async readObservation(token) {
          calls += 1;
          // The first read is the live control before the snapshot; everything after is an outage.
          return calls === 1 ? readObservation(token) : { status: 503, decodedDecision: false };
        },
      };
    })
  );
  assert.notEqual(result.outcome, "pass", legacyDetail(result));
  assert.equal(legacyOutcomeName(result.outcome), "not-verified", legacyDetail(result));
});

it("compaction restore is not verified when no live read works after the durable reopen", async () => {
  const result = await outcome(
    COMPACTION,
    target((fixture) => {
      const { readObservation } = fixture;
      const restart = fixture.restartFromDurableHistory;
      assert.ok(readObservation && restart);
      let restarted = false;
      return {
        async restartFromDurableHistory() {
          await restart();
          restarted = true;
        },
        async readObservation(token) {
          const status = await readObservation(token);
          // After the reopen the read path refuses every token, so a refusal proves nothing about revocation.
          return restarted ? { status: 401, decodedDecision: true } : status;
        },
      };
    })
  );
  assert.equal(legacyOutcomeName(result.outcome), "not-verified", legacyDetail(result));
});

it("a terminal record that names only the grant does not stand for the complete terminal state", async () => {
  const result = await outcome(
    TERMINAL,
    target((fixture) => {
      const evidence = fixture.erasureEvidence;
      assert.ok(evidence);
      return {
        erasureEvidence: {
          ...evidence,
          async readTerminalRecord(grantId) {
            return { grantId };
          },
        },
      };
    })
  );
  assert.equal(legacyOutcomeName(result.outcome), "not-verified", legacyDetail(result));
});

it("a deleted value that the record carries JSON-escaped still fails the terminal record check", async () => {
  const sentinel = 'pdpp "quoted" \\ source payload sentinel';
  const result = await outcome(
    TERMINAL,
    target((fixture) => {
      const evidence = fixture.erasureEvidence;
      assert.ok(evidence?.readTerminalRecord);
      const { readTerminalRecord } = evidence;
      return {
        erasureEvidence: {
          ...evidence,
          readSourceSentinel: () => Promise.resolve(sentinel),
          async readTerminalRecord(grantId) {
            const record = (await readTerminalRecord(grantId)) as Record<string, unknown>;
            return { ...record, payload: { value: sentinel } };
          },
        },
      };
    })
  );
  assert.equal(legacyOutcomeName(result.outcome), "fail", legacyDetail(result));
});

it("an unescaped-unsafe source value that the record does not carry is not verified", async () => {
  const result = await outcome(
    TERMINAL,
    target((fixture) => {
      const evidence = fixture.erasureEvidence;
      assert.ok(evidence);
      return {
        erasureEvidence: { ...evidence, readSourceSentinel: () => Promise.resolve('pdpp "quoted" sentinel value') },
      };
    })
  );
  assert.equal(legacyOutcomeName(result.outcome), "not-verified", legacyDetail(result));
});

it("the proof fixture still passes all three erasure evidence cases", async () => {
  for (const suffix of [NOTICES, COMPACTION, TERMINAL]) {
    // biome-ignore lint/performance/noAwaitInLoops: one fixture per case.
    const result = await outcome(
      suffix,
      target(() => ({}))
    );
    assert.equal(legacyOutcomeName(result.outcome), "pass", `${suffix}: ${legacyDetail(result)}`);
  }
});

it("a durability notice that claims survival of disk loss fails even when no pending action was acknowledged", async () => {
  const result = await outcome(
    "D4-owner-discloses-durability-and-cache-limits",
    target((fixture) => {
      const evidence = fixture.erasureEvidence;
      assert.ok(evidence?.durabilityNotice);
      const { durabilityNotice } = evidence;
      return {
        ownerEnd: () => Promise.resolve({ acknowledged: false }) as ReturnType<LifecycleFixture["ownerEnd"]>,
        erasureEvidence: {
          ...evidence,
          async durabilityNotice() {
            const view = await durabilityNotice();
            return view && { ...view, claimsSurvivalOfHistoryDiskLoss: true };
          },
        },
      };
    })
  );
  assert.equal(legacyOutcomeName(result.outcome), "fail", legacyDetail(result));
});

const CORE_1828 = /Core 1828/u;
const absentDurability = (ownerSurfacesRead: readonly string[]) =>
  target((fixture) => {
    const evidence = fixture.erasureEvidence;
    assert.ok(evidence);
    return {
      erasureEvidence: {
        ...evidence,
        durabilityNotice: () => Promise.resolve({ absent: true as const, ownerSurfacesRead }),
      },
    };
  });

it("an owner surface read that carries no durability statement fails after the owner action", async () => {
  const result = await outcome(
    "D4-owner-discloses-durability-and-cache-limits",
    absentDurability(["/pdpp/v1/grants", "/pdpp/v1/owner/lifecycle/history"])
  );
  assert.equal(legacyOutcomeName(result.outcome), "fail", legacyDetail(result));
  assert.match(legacyDetail(result), CORE_1828);
});

it("a declared absence with no owner surface named is not run rather than failed", async () => {
  const result = await outcome("D4-owner-discloses-durability-and-cache-limits", absentDurability([]));
  assert.equal(legacyOutcomeName(result.outcome), "not-verified", legacyDetail(result));
});

it("an adapter that says nothing about the durability statement is not run", async () => {
  const result = await outcome(
    "D4-owner-discloses-durability-and-cache-limits",
    target((fixture) => {
      const evidence = fixture.erasureEvidence;
      assert.ok(evidence);
      const { durabilityNotice: _silent, ...rest } = evidence;
      return { erasureEvidence: rest };
    })
  );
  assert.equal(legacyOutcomeName(result.outcome), "not-verified", legacyDetail(result));
});

it("an unavailable post-reopen instruction observation does not prove lost history", async () => {
  const result = await outcome(
    COMPACTION,
    target((fixture) => {
      const evidence = fixture.erasureEvidence;
      assert.ok(evidence);
      return { erasureEvidence: { ...evidence, instruction: () => Promise.resolve(null) } };
    })
  );
  assert.equal(legacyOutcomeName(result.outcome), "not-verified", legacyDetail(result));
});

it("compaction cannot prove recovery from status-only restore refusals", async () => {
  const result = await outcome(
    COMPACTION,
    target((fixture) => {
      const { readObservation } = fixture;
      assert.ok(readObservation);
      return {
        readObservation: async (token) => {
          const observation = await readObservation(token);
          return { ...observation, decodedDecision: observation.status === 200 };
        },
      };
    })
  );
  assert.equal(legacyOutcomeName(result.outcome), "not-verified", legacyDetail(result));
});

it("a decoded successful non-200 read after restoration still disproves erasure enforcement", async () => {
  const result = await outcome(
    COMPACTION,
    target((fixture) => {
      const { readObservation } = fixture;
      assert.ok(readObservation);
      let calls = 0;
      return {
        async readObservation(token) {
          calls += 1;
          return calls === 2 ? { status: 206, decodedDecision: true } : readObservation(token);
        },
      };
    })
  );
  assert.equal(legacyOutcomeName(result.outcome), "fail", legacyDetail(result));
});
