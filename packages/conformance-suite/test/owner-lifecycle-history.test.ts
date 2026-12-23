// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import { stop } from "../src/harness/case-stop.ts";
import { startClientFixture } from "../src/harness/client-adapter.ts";
import type { OwnerEndingScope, OwnerLifecycleFixture } from "../src/harness/owner-lifecycle.ts";
import type { OwnerLifecycleFault } from "../src/harness/standins/owner-lifecycle-faults.ts";
import { FAMILY_CASES } from "../src/tests/family-registry.ts";
import { openStandInOwnerLifecycle } from "../src/harness/standins/owner-lifecycle-adapter.ts";
import { OWNER_DIRECT_READ_CASES, reportedHistoryCurrency } from "../src/tests/owner-direct-reads.ts";
import { OWNER_LIFECYCLE_AUTHORITY_CASES } from "../src/tests/owner-lifecycle-authority.ts";
import { OWNER_ENDING_CASES } from "../src/tests/owner-lifecycle-ending.ts";
import { OWNER_INSTRUCTION_CASES } from "../src/tests/owner-lifecycle-instructions.ts";
import { REAL_PAUSE } from "../src/tests/owner-lifecycle-kit.ts";
import { OWNER_REPORT_CASES } from "../src/tests/owner-lifecycle-reports.ts";
import { runLegacyFamilyAssertions } from "./legacy-outcome-kit.ts";

test("ordinary history evidence distinguishes current, non-current, and unknown answers", () => {
  assert.equal(reportedHistoryCurrency({ status: 200, json: { current: true } }), true);
  assert.equal(reportedHistoryCurrency({ status: 200, json: { current: false } }), false);
  assert.equal(reportedHistoryCurrency({ status: 200, json: { current: "true" } }), undefined);
  assert.equal(reportedHistoryCurrency({ status: 200, json: {} }), undefined);
  assert.equal(reportedHistoryCurrency({ status: 503, json: { current: true } }), undefined);
});

const cases = [
  ...OWNER_ENDING_CASES,
  ...OWNER_LIFECYCLE_AUTHORITY_CASES,
  ...OWNER_DIRECT_READ_CASES,
  ...OWNER_INSTRUCTION_CASES,
  ...OWNER_REPORT_CASES,
];
// The cases pause in real time to separate two recorded times. This stand-in keeps its own clock, so a pause moves it.
REAL_PAUSE.wait = (ms, fixture) => fixture.advanceTo(fixture.now() + ms);

/**
 * Records that decide nothing on this moved-clock stand-in whatever fault is seeded. AS-42c, 7-1746-2 and 7-1746-4 wait
 * for a short grant to end on the real clock (owner-advance-erasure-real-expiry.test.ts).
 * AS-43a is Not applicable when no processing permission is advertised (Core 1650).
 */
const ALWAYS: Readonly<Record<string, string>> = {
  "AS-42c": "not-verified",
  "7-1746-2": "not-verified",
  "7-1746-4": "not-verified",
  "AS-43a": "not-applicable",
};
const MISSING_OWNER_OPERATION = /owner-ending and erasure-history operation/u;

for (const scenario of cases) {
  test(`${scenario.caseId} judges the real fixture exchanges and names missing inputs`, async (t) => {
    const peer = await startClientFixture();
    t.after(peer.close);
    assert.ok(FAMILY_CASES.tokens?.includes(scenario));
    const clean = await runLegacyFamilyAssertions(scenario, { families: { tokens: peer.tokenLifecycle } });
    for (const [index, item] of clean.entries()) {
      const id = scenario.requirements[index]?.id ?? "";
      assert.equal(item.outcome, ALWAYS[id] ?? "pass", `${id}: ${JSON.stringify(item)}`);
    }
    const { openOwnerLifecycle: _open, ...missing } = peer.tokenLifecycle;
    const absent = await runLegacyFamilyAssertions(scenario, { families: { tokens: missing } });
    for (const item of absent) {
      assert.equal(item.outcome, "not-verified");
      assert.match(item.missingInput, MISSING_OWNER_OPERATION);
      assert.equal(item.cause, "target");
    }
  });
}

// These are the full non-pass vectors. Several faults affect two requirements
// that describe the same observable event in Core. All omitted records must pass.
const mutations: readonly {
  fault: OwnerLifecycleFault;
  fails: readonly string[];
  unverified?: readonly string[];
}[] = [
  { fault: "default-missing-disposition", fails: ["7.15-9b", "AS-41a", "P1-2"] },
  { fault: "default-missing-at-owner-review", fails: ["7.15-9b", "AS-41a"] },
  { fault: "default-missing-at-owner-api", fails: ["7.15-9b", "AS-41a", "P1-2"] },
  { fault: "reword-owner-history", fails: [] },
  { fault: "omit-optional-deletion-date", fails: ["D5-4"] },
  { fault: "negate-deletion-duty", fails: ["7.15-12", "AS-43a"] },
  { fault: "extra-history-metadata", fails: [] },
  // Core P9 checks coverage of held copies without prescribing the roster's size.
  { fault: "extra-decommission-grant", fails: [] },
  // Core 1566: the affected set holds every grant of the client, those of earlier cases on a shared server included.
  // The cases that end a whole client stop first, because their owner cannot answer for a grant they did not make.
  { fault: "extra-disconnect-grant", fails: [], unverified: ["7.15-9b", "AS-41a", "P1-2"] },
  // A notice the suite cannot read is Not verified; only a contradiction or an observed empty section fails (Core 1652).
  {
    fault: "malformed-owner-review",
    // A review answer that is not the built-in shape and has no declared decoder is Not run, naming ownerLifecycleView.
    fails: [],
    unverified: ["P1-1", "7.15-11", "7.15-12", "AS-41b", "AS-43a", "7.15-4b"],
  },
  { fault: "preselect-disposition", fails: ["P1-1", "AS-41b", "P7-2", "7.15-4b", "P9-1"] },
  // A live grant shown as an ended one (Core 1566): the affected set names the wrong role.
  { fault: "record-for-live-grant", fails: ["AS-41b"] },
  // A window_closed grant shown as record-disposition (Core 1483, 1566): the roster names the wrong role.
  { fault: "record-for-window-closed-grant", fails: ["AS-41b"] },
  { fault: "omit-single-use", fails: ["P1-1", "7.15-11", "AS-41b"], unverified: ["7.15-12"] },
  { fault: "omit-retention-limit", fails: ["7.15-11"] },
  { fault: "omit-delete-scope", fails: [], unverified: ["7.15-12", "AS-43a"] },
  { fault: "apply-one-choice-to-all", fails: ["7.15-9b", "AS-41a", "P1-2", "P1-3", "AS-41b"], unverified: ["P1-5"] },
  { fault: "ignore-erasure-after-keep", fails: ["P1-5"] },
  { fault: "hide-security-reason", fails: ["P7-2"] },
  // The reason code and the operator's text apart, and the choice on the review: the same owner display, judged the same.
  { fault: "split-security-display", fails: [] },
  // The same split display, but the owner is never given the operator's text: the reason is missing, so P7-2 fails.
  { fault: "split-security-no-reason", fails: ["P7-2"] },
  // The same split display, but the review the ending leads to offers no choice: nothing is offered, so P7-2 fails.
  { fault: "split-security-no-choices", fails: ["P7-2"] },
  // 7.15-4b is judged on the ending the client makes by revoking its own credential, not on the security ending.
  { fault: "hide-client-ending-reason", fails: ["7.15-4b"] },
  // P7-3 no longer fails here: it decided from a clock moved between the ending and the choice, which the case no longer does.
  { fault: "security-ending-erases", fails: ["P7-1", "P7-2"] },
  { fault: "ignore-security-delete", fails: ["P7-3"] },
  { fault: "omit-decommission-grant", fails: ["P9-1", "P9-2"] },
  { fault: "omit-decommission-warning", fails: ["P9-2"] },
  {
    fault: "immediate-keeps-active",
    fails: [
      "AS-41b",
      "7.15-9b",
      "AS-41a",
      "P1-2",
      "P1-3",
      "P7-1",
      "P7-2",
      "7.15-4b",
      "P7-3",
      "AS-42b",
      "P9-2",
      "7-1746-2",
      "7-1746-4",
      "AS-42a",
      "7-1652-0",
      "AS-42d",
      "AS-43c",
      "D5-3",
      "D5-5",
      "D5-6",
    ],
    unverified: [
      "C4-4",
      "P1-5",
      "7-1748-1",
      "7-1748-2",
      "AS-43b",
      "D5-4",
      "7-1748-3",
      "AS-42e",
      "C9-4",
      "C9-5",
      "C9-6",
      "7.L1808-1",
    ],
  },
  { fault: "advance-ends-early", fails: ["AS-42c", "7-1746-2"] },
  { fault: "advance-restarts-clock", fails: ["7-1746-2"] },
  { fault: "new-wrong-clock", fails: ["P1-5", "P7-3", "AS-42b", "7-1746-4", "AS-42a", "7-1652-0", "AS-42d"] },
  { fault: "first-return-at-acceptance", fails: ["7-1652-0", "AS-42d"] },
  { fault: "drop-exception-report", fails: ["AS-42d", "7-1748-3", "AS-42e", "C9-4", "C9-5"] },
  { fault: "drop-first-completion", fails: ["7-1748-1", "AS-42d", "D5-4"] },
  { fault: "overwrite-first-report", fails: ["7-1748-2"] },
  { fault: "overwrite-retained", fails: ["7-1748-3", "C9-5"] },
  { fault: "display-retained-as-completed", fails: ["AS-42e", "C9-4", "C9-5"] },
  { fault: "accept-invalid-retained-end", fails: ["7-1748-3", "AS-42e", "C9-5", "C9-6"] },
  {
    fault: "arrival-as-receipt",
    fails: ["P9-2", "7-1748-1", "AS-42d", "AS-43b", "AS-43c", "C4-4", "D5-3", "D5-4", "D5-5", "D5-6"],
  },
  {
    fault: "infer-client-receipt",
    fails: ["P9-2", "7-1748-1", "AS-42d", "AS-43b", "AS-43c", "C4-4", "D5-3", "D5-4", "D5-6"],
  },
  { fault: "hide-unreported-receipt", fails: ["P9-2", "7-1748-1", "AS-42d", "D5-4", "D5-6"] },
  { fault: "deadline-from-acceptance", fails: ["AS-43b", "D5-4", "D5-5"] },
  { fault: "deadline-from-first-return", fails: ["AS-43b", "D5-5"] },
  { fault: "deadline-before-receipt", fails: ["C4-4", "AS-43b", "AS-43c", "D5-3", "D5-6"] },
  { fault: "misreport-sent-stage", fails: ["AS-43c", "D5-3", "P9-2"] },
  { fault: "ack-failed-write", fails: ["AS-42a"] },
  { fault: "lose-persisted-instruction", fails: ["AS-42a"] },
  { fault: "accept-pending-write", fails: [] },
  // Undetected by design: the case observes the token's declared expiry and one accepted write, and waits for no bound.
  { fault: "recovery-deadline-from-issuance", fails: [] },
  { fault: "distinguish-foreign-lifecycle-token", fails: ["7-1739-2"] },
  { fault: "share-lifecycle-query-quota", fails: ["7.21-21b"] },
  { fault: "read-with-lifecycle-recovery", fails: ["7.22-9b"] },
  { fault: "omit-latest-terminal-event", fails: ["7.23-6b"] },
  { fault: "skip-direct-history-check", fails: ["7.23-9"] },
  { fault: "trust-restored-history", fails: ["7.23-14b"] },
  { fault: "read-with-unknown-history", fails: ["7.23-16b"] },
];

// The MUST record under which AS-41b files its departure: 7.15-10 when a choice is preselected, else 7.15-2.
const FILED_UNDER: Partial<Record<OwnerLifecycleFault, string>> = {
  "preselect-disposition": "7.15-10",
  "omit-single-use": "7.15-2",
  "record-for-live-grant": "7.15-2",
  "record-for-window-closed-grant": "7.15-2",
  "apply-one-choice-to-all": "7.15-2",
  "immediate-keeps-active": "7.15-2",
};

for (const { fault, fails, unverified = [] } of mutations) {
  test(`${fault} gives every owner lifecycle record its own expected outcome`, async (t) => {
    const peer = await startClientFixture();
    t.after(peer.close);
    peer.tokenLifecycle.ownerLifecycleFault(fault);
    const outcomes: Array<readonly [string, string | undefined]> = [];
    for (const scenario of cases) {
      // biome-ignore lint/performance/noAwaitInLoops: a seeded fault is shared, but each case has its own namespace.
      const results = await runLegacyFamilyAssertions(scenario, { families: { tokens: peer.tokenLifecycle } });
      outcomes.push(
        ...scenario.requirements.map(({ id }, index) => {
          const result = results[index];
          // A departure from a Core statement is filed under the MUST that carries it, not left as a suite error.
          return [id, result && "blockedBy" in result ? `filed-under:${result.blockedBy}` : result?.outcome] as const;
        })
      );
    }
    function expected(id: string) {
      const always = ALWAYS[id];
      if (always) {
        return always;
      }
      if (id === "AS-41b" && fails.includes(id)) {
        return `filed-under:${FILED_UNDER[fault]}`;
      }
      if (fails.includes(id)) {
        return "fail";
      }
      return unverified.includes(id) ? "not-verified" : "pass";
    }
    assert.deepEqual(
      outcomes,
      cases.flatMap(({ requirements }) => requirements.map(({ id }) => [id, expected(id)]))
    );
  });
}

async function runWithOwnerFixture(
  id: string,
  change: (fixture: OwnerLifecycleFixture) => OwnerLifecycleFixture,
  fault?: OwnerLifecycleFault
) {
  const peer = await startClientFixture();
  try {
    if (fault) {
      peer.tokenLifecycle.ownerLifecycleFault(fault);
    }
    const scenario = cases.find(({ requirements }) => requirements.some((record) => record.id === id));
    const open = peer.tokenLifecycle.openOwnerLifecycle;
    assert.ok(scenario && open);
    const outcomes = await runLegacyFamilyAssertions(scenario, {
      families: {
        tokens: {
          ...peer.tokenLifecycle,
          openOwnerLifecycle: async () => change(await open()),
        },
      },
    });
    return Object.fromEntries(scenario.requirements.map((record, index) => [record.id, outcomes[index]]));
  } finally {
    await peer.close();
  }
}

test("the owner roster verdict requires the JSON actually captured at the review surface", async () => {
  const outcomes = await runWithOwnerFixture("P1-1", (fixture) => {
    const history = fixture.ownerHistory;
    assert.ok(history);
    return {
      ...fixture,
      ownerHistory: {
        ...history,
        endingSurfaces: history.endingSurfaces.map((surface) => ({
          ...surface,
          ...(surface.review && {
            review: async (scope: OwnerEndingScope) => {
              const reply = await surface.review?.(scope);
              assert.ok(reply);
              return { ...reply, json: { grants: [] } };
            },
          }),
        })),
      },
    };
  });
  assert.equal(outcomes["P1-1"]?.outcome, "not-verified");
  assert.ok(outcomes["P1-1"].missingInput.includes("capture"));
});

test("a partial ending-interface inventory cannot pass the every-interface clause", async () => {
  const outcomes = await runWithOwnerFixture("AS-41a", (fixture) => {
    const history = fixture.ownerHistory;
    assert.ok(history);
    return { ...fixture, ownerHistory: { ...history, endingSurfaces: history.endingSurfaces.slice(0, 1) } };
  });
  assert.equal(outcomes["AS-41a"]?.outcome, "not-verified");
  assert.ok(outcomes["AS-41a"].missingInput.includes("inventory"));
});

test("a deployment that serves no ending-interface inventory cannot pass the every-interface clause", async () => {
  const outcomes = await runWithOwnerFixture("AS-41a", (fixture) => {
    const history = fixture.ownerHistory;
    assert.ok(history);
    const { endingInventory: _served, ...captures } = history.captures ?? { endpoints: {} };
    return { ...fixture, ownerHistory: { ...history, captures } };
  });
  assert.equal(outcomes["AS-41a"]?.outcome, "not-verified");
  assert.ok(outcomes["AS-41a"].missingInput.includes("inventory"));
  assert.equal(outcomes["7.15-9b"]?.outcome, "not-verified");
  // The programmatic interface was exercised and judged on its own; only the "every interface" clauses wait.
  assert.equal(outcomes["P1-2"]?.outcome, "pass");
});

test("a deployment that cannot wait out a single-use window still gets its affected-set verdict", async () => {
  const outcomes = await runWithOwnerFixture("P1-1", (fixture) => ({
    ...fixture,
    advanceTo: () => Promise.reject(stop.control("lifecycleDeployment.open.advanceTo", "real clock")),
  }));
  assert.equal(outcomes["P1-1"]?.outcome, "pass");
  assert.equal(outcomes["7.15-11"]?.outcome, "not-verified");
});

test("a deployment with no stored-instruction readback gets the client-receipt verdict from the owner display", async () => {
  const outcomes = await runWithOwnerFixture("D5-5", (fixture) => {
    const history = fixture.ownerHistory;
    assert.ok(history);
    return {
      ...fixture,
      ownerHistory: {
        ...history,
        instruction: () =>
          Promise.reject(stop.control("tokens.openOwnerLifecycle.ownerHistory.instruction", "no ledger")),
      },
    };
  });
  assert.equal(outcomes["D5-5"]?.outcome, "pass");
});

const withoutLedger = (fixture: OwnerLifecycleFixture): OwnerLifecycleFixture => {
  const history = fixture.ownerHistory;
  assert.ok(history);
  return {
    ...fixture,
    ownerHistory: {
      ...history,
      instruction: () =>
        Promise.reject(stop.control("tokens.openOwnerLifecycle.ownerHistory.instruction", "no ledger")),
    },
  };
};

test("a deployment with no stored-instruction readback gets the retained-report verdicts from the owner display", async () => {
  const outcomes = await runWithOwnerFixture("C9-4", withoutLedger);
  for (const id of ["7-1748-3", "AS-42e", "C9-4", "C9-5", "C9-6"]) {
    assert.equal(outcomes[id]?.outcome, "pass", `${id}: ${JSON.stringify(outcomes[id])}`);
  }
});

test("without a stored-instruction readback, an accepted invalid retention end fails the refusal records", async () => {
  const outcomes = await runWithOwnerFixture("C9-4", withoutLedger, "accept-invalid-retained-end");
  assert.equal(outcomes["C9-6"]?.outcome, "fail");
  assert.equal(outcomes["AS-42e"]?.outcome, "fail");
  assert.equal(outcomes["C9-4"]?.outcome, "pass");
});

test("without a stored-instruction readback, a retained report shown as completed fails the display records", async () => {
  const outcomes = await runWithOwnerFixture("C9-4", withoutLedger, "display-retained-as-completed");
  assert.equal(outcomes["C9-4"]?.outcome, "fail");
  assert.equal(outcomes["AS-42e"]?.outcome, "fail");
  assert.equal(outcomes["C9-6"]?.outcome, "pass");
});

test("without a stored-instruction readback, a correction that overwrites the earlier retained report fails 7-1748-3", async () => {
  const outcomes = await runWithOwnerFixture("C9-4", withoutLedger, "overwrite-retained");
  assert.equal(outcomes["7-1748-3"]?.outcome, "fail");
});

test("without a stored-instruction readback, a deletion date shown after redelivery fails C4-4", async () => {
  const outcomes = await runWithOwnerFixture("C4-4", withoutLedger, "deadline-before-receipt");
  assert.equal(outcomes["C4-4"]?.outcome, "fail");
});

test("failure to end the third grant cannot hide the earlier two-grant owner review", async () => {
  const outcomes = await runWithOwnerFixture("P1-1", (fixture) => ({
    ...fixture,
    ownerEnd: () => Promise.resolve({ acknowledged: false, status: 500 }),
  }));
  assert.equal(outcomes["P1-1"]?.outcome, "pass");
  assert.equal(outcomes["AS-41b"]?.outcome, "not-verified");
  assert.equal(outcomes["AS-41b"].blockedBy, "7.15-2");
});

test("a failed erasure setup cannot hide the already observed decommission roster", async () => {
  const outcomes = await runWithOwnerFixture("P9-1", (fixture) => ({
    ...fixture,
    ownerErase: () => Promise.resolve({ acknowledged: false }),
  }));
  assert.equal(outcomes["P9-1"]?.outcome, "pass");
  // With the erasure unacknowledged, the sent and received stages cannot be observed: not a decision.
  assert.equal(outcomes["P9-2"]?.outcome, "not-verified");
});

test("the sent verdict and timing evidence survive a missing recovery input", async () => {
  const outcomes = await runWithOwnerFixture("D5-3", (fixture) => {
    const { recover: _recover, ...withoutRecovery } = fixture;
    return withoutRecovery;
  });
  assert.equal(outcomes["D5-3"]?.outcome, "pass");
  assert.equal(outcomes["7-1652-0"]?.outcome, "pass");
  assert.equal(outcomes["C4-4"]?.outcome, "pass");
  assert.equal(outcomes["D5-4"]?.outcome, "not-verified");
});

test("duplicate controls cannot stand in for a second ending interface", async () => {
  const outcomes = await runWithOwnerFixture("AS-41a", (fixture) => {
    const history = fixture.ownerHistory;
    const first = history?.endingSurfaces[0];
    assert.ok(history && first);
    return { ...fixture, ownerHistory: { ...history, endingSurfaces: [first, first] } };
  });
  assert.equal(outcomes["AS-41a"]?.outcome, "not-verified");
  assert.ok(outcomes["AS-41a"].missingInput.includes("inventory"));
});

test("an asserted stop time cannot supply the processing witness", async () => {
  const outcomes = await runWithOwnerFixture("AS-43a", (fixture) => {
    const history = fixture.ownerHistory;
    assert.ok(history?.captures);
    return {
      ...fixture,
      ownerHistory: {
        ...history,
        issueProcessingControl: () =>
          Promise.resolve({ grantId: "synthetic-grant", stopUseBy: "2027-01-01T01:00:00Z" }),
        captures: { ...history.captures, processing: { supported: true, source: "Synthetic adapter claim" } },
      },
    };
  });
  assert.equal(outcomes["AS-43a"]?.outcome, "not-verified");
  assert.ok(outcomes["AS-43a"].missingInput.includes("actual overlapping processing grant"));
});

test("an observed empty processing advertisement is enough for the not-applicable processing subcase", async () => {
  const outcomes = await runWithOwnerFixture("AS-43a", (fixture) => {
    const history = fixture.ownerHistory;
    assert.ok(history?.captures);
    const { processing: _declared, ...captures } = history.captures;
    return { ...fixture, ownerHistory: { ...history, captures } };
  });
  const outcome = outcomes["AS-43a"];
  assert.equal(outcome?.outcome, "not-applicable");
});

test("P7-1 decides from the lifecycle answer and never reads the stored instruction", async () => {
  const outcomes = await runWithOwnerFixture("P7-1", (fixture) => {
    const history = fixture.ownerHistory;
    assert.ok(history);
    return {
      ...fixture,
      ownerHistory: {
        ...history,
        instruction: () => {
          throw new Error("P7-1 must not read the stored instruction");
        },
      },
    };
  });
  assert.equal(outcomes["P7-1"]?.outcome, "pass");
});

test("owner keep terms require the actual issued grant as their independent comparison", async () => {
  const outcomes = await runWithOwnerFixture("7.15-11", (fixture) => ({
    ...fixture,
    issue: async (options) => {
      const grant = await fixture.issue(options);
      if (!grant) {
        return null;
      }
      return {
        accessToken: grant.accessToken,
        clientId: grant.clientId,
        grantId: grant.grantId,
        expiresAt: grant.expiresAt,
        tokenExpiresAt: grant.tokenExpiresAt,
        issuedGrant: grant.issuedGrant,
      };
    },
  }));
  assert.equal(outcomes["P1-1"]?.outcome, "pass");
  assert.equal(outcomes["7.15-11"]?.outcome, "not-verified");
  assert.ok(outcomes["7.15-11"].missingInput.includes("issued grant"));
});

test("an adapter cannot supply direct read currency by editing the captured trace", async () => {
  const outcomes = await runWithOwnerFixture("7.23-9", (fixture) => {
    const history = fixture.ownerHistory;
    const open = history?.openDirectReads;
    assert.ok(history && open);
    return {
      ...fixture,
      ownerHistory: {
        ...history,
        openDirectReads: async () => {
          const direct = await open();
          return {
            ...direct,
            trace: async (id) => {
              const reply = await direct.trace(id);
              return { ...reply, json: { ...(reply.json as object), usedPositions: [101] } };
            },
          };
        },
      },
    };
  });
  assert.equal(outcomes["7.23-9"]?.outcome, "not-verified");
  assert.ok(outcomes["7.23-9"].missingInput.includes("capture of the enforcement decision"));
});

test("projected grants cannot establish the two-client lifecycle control without OAuth captures", async () => {
  const outcomes = await runWithOwnerFixture("7-1739-2", (fixture) => ({
    ...fixture,
    issue: async (options) => {
      const grant = await fixture.issue(options);
      if (!grant) {
        return null;
      }
      const { issuanceCapture: _capture, ...projected } = grant;
      return projected;
    },
  }));
  assert.equal(outcomes["7-1739-2"]?.outcome, "not-verified");
  assert.ok(outcomes["7-1739-2"].missingInput.includes("captured OAuth issue"));
});

test("inactive recovery introspection must actually submit the issued recovery token", async () => {
  const outcomes = await runWithOwnerFixture("7.22-9b", (fixture) => {
    const history = fixture.ownerHistory;
    const introspect = history?.introspect;
    assert.ok(history && introspect);
    return {
      ...fixture,
      ownerHistory: { ...history, introspect: () => introspect("unrelated-synthetic-credential") },
    };
  });
  assert.equal(outcomes["7.22-9b"]?.outcome, "not-verified");
  assert.ok(outcomes["7.22-9b"].missingInput.includes("matching inactive introspection"));
});

// A product may review at one endpoint and take the owner's action at another (for example GET .../grants/affected, POST .../grants/end).
function splitEndpoints(declareSubmitEndpoint: boolean) {
  return (fixture: OwnerLifecycleFixture): OwnerLifecycleFixture => {
    const history = fixture.ownerHistory;
    const programmatic = history?.endingSurfaces.find(({ kind }) => kind === "programmatic");
    assert.ok(history && programmatic?.endpoint);
    return {
      ...fixture,
      ownerHistory: {
        ...history,
        endingSurfaces: history.endingSurfaces.map((surface) =>
          surface.kind === "interactive"
            ? {
                ...surface,
                submit: programmatic.submit,
                ...(declareSubmitEndpoint && { submitEndpoint: programmatic.endpoint }),
              }
            : surface
        ),
      },
    };
  };
}

test("an owner acknowledgement posted to its own endpoint is bound when submitEndpoint names it", async () => {
  const outcomes = await runWithOwnerFixture("7.23-6b", splitEndpoints(true));
  assert.equal(outcomes["7.23-6b"]?.outcome, "pass", JSON.stringify(outcomes["7.23-6b"]));
});

test("7.23-6b is judged on the ordinary records read when the deployment serves no direct-read trace", async () => {
  const outcomes = await runWithOwnerFixture("7.23-6b", (fixture) => {
    const history = fixture.ownerHistory;
    assert.ok(history);
    const { openDirectReads: _omitted, ...withoutTrace } = history;
    return { ...fixture, ownerHistory: withoutTrace };
  });
  assert.equal(outcomes["7.23-6b"]?.outcome, "pass", JSON.stringify(outcomes["7.23-6b"]));
});

test("P1-3 is judged without the single-use window when the deployment's own clock cannot be waited out", async () => {
  const outcomes = await runWithOwnerFixture("P1-3", (fixture) => ({
    ...fixture,
    advanceTo: () => Promise.reject(stop.control("lifecycleDeployment.open.advanceTo", "real clock")),
  }));
  assert.equal(outcomes["P1-3"]?.outcome, "pass", JSON.stringify(outcomes["P1-3"]));
});

test("an acknowledgement posted away from every declared endpoint is still unbound", async () => {
  const outcomes = await runWithOwnerFixture("7.23-6b", splitEndpoints(false));
  assert.equal(outcomes["7.23-6b"]?.outcome, "not-verified");
  assert.ok(outcomes["7.23-6b"].missingInput.includes("matching capture of the owner's acknowledgement"));
});

test("an acknowledged erasure that survives only a plain restart is not run for AS-42a, never passed", async () => {
  const outcomes = await runWithOwnerFixture("AS-42a", (fixture) => {
    const history = fixture.ownerHistory;
    assert.ok(history?.reopenInstructions);
    const { failNextInstructionWrite: _failNext, ...ordinary } = history;
    const { restartAfterCrash: _kill, ...withoutKill } = fixture;
    return { ...withoutKill, restartFromDurableHistory: history.reopenInstructions, ownerHistory: ordinary };
  });
  assert.equal(outcomes["AS-42a"]?.outcome, "not-verified");
});

// The controlled defect the pass audit named: an acknowledgement that does not follow the durable record. The defective
// stand-in appends the instruction to its journal only at a graceful stop, so a plain restart cannot tell it from a right
// server; the process kill at once after the acknowledgement does.
async function killCase(fault?: OwnerLifecycleFault) {
  const peer = await startClientFixture();
  try {
    if (fault) {
      peer.tokenLifecycle.ownerLifecycleFault(fault);
    }
    const scenario = cases.find(({ requirements }) => requirements.some((record) => record.id === "AS-42a"));
    const open = peer.tokenLifecycle.openOwnerLifecycle;
    assert.ok(scenario && open);
    const [outcome] = await runLegacyFamilyAssertions(scenario, {
      families: {
        tokens: {
          ...peer.tokenLifecycle,
          openOwnerLifecycle: async () => {
            const fixture = await open();
            assert.ok(fixture.ownerHistory);
            const { failNextInstructionWrite: _failNext, ...ordinary } = fixture.ownerHistory;
            return { ...fixture, ownerHistory: ordinary };
          },
        },
      },
    });
    return { outcome, plain: fault ? await plainRestartOutcome(fault) : undefined };
  } finally {
    await peer.close();
  }
}

async function plainRestartOutcome(fault: OwnerLifecycleFault) {
  const peer = await startClientFixture();
  try {
    peer.tokenLifecycle.ownerLifecycleFault(fault);
    const scenario = cases.find(({ requirements }) => requirements.some((record) => record.id === "AS-42a"));
    const open = peer.tokenLifecycle.openOwnerLifecycle;
    assert.ok(scenario && open);
    const [outcome] = await runLegacyFamilyAssertions(scenario, {
      families: {
        tokens: {
          ...peer.tokenLifecycle,
          openOwnerLifecycle: async () => {
            const fixture = await open();
            const history = fixture.ownerHistory;
            assert.ok(history?.reopenInstructions);
            const { failNextInstructionWrite: _failNext, ...ordinary } = history;
            const { restartAfterCrash: _kill, ...withoutKill } = fixture;
            return { ...withoutKill, restartFromDurableHistory: history.reopenInstructions, ownerHistory: ordinary };
          },
        },
      },
    });
    return outcome?.outcome;
  } finally {
    await peer.close();
  }
}

test("AS-42a passes when the server is killed at once after the acknowledgement and still returns the instruction", async () => {
  const { outcome } = await killCase();
  assert.equal(outcome?.outcome, "pass", JSON.stringify(outcome));
  assert.ok(JSON.stringify(outcome).includes("Isolated control"));
});

test("AS-42a fails a server that acknowledges before it records, which a plain restart cannot tell from a right server", async () => {
  const { outcome, plain } = await killCase("ack-before-record");
  assert.equal(outcome?.outcome, "fail", JSON.stringify(outcome));
  assert.notEqual(plain, "pass");
});

test("AS-42a without a restart is not run for the restart, never passed", async () => {
  const outcomes = await runWithOwnerFixture("AS-42a", (fixture) => {
    const history = fixture.ownerHistory;
    assert.ok(history);
    const { failNextInstructionWrite: _failNext, ...ordinary } = history;
    const { restartAfterCrash: _kill, ...withoutKill } = fixture;
    return { ...withoutKill, ownerHistory: ordinary };
  });
  assert.equal(outcomes["AS-42a"]?.outcome, "not-verified");
});

// A target with no control for its quota keeps one of its own (one reference product's is an hour long). The case waits for
// the next interval in real time and queries every grant again. The stand-in admits five queries per interval, has no
// quota control to give, and runs on a clock the wait moves.
async function quotaWithoutControl(fault?: OwnerLifecycleFault) {
  const peer = await startClientFixture();
  try {
    const scenario = cases.find(({ requirements }) => requirements.some((record) => record.id === "7.21-21b"));
    assert.ok(scenario);
    const [outcome] = await runLegacyFamilyAssertions(scenario, {
      families: {
        tokens: {
          ...peer.tokenLifecycle,
          openOwnerLifecycle: async () => {
            const fixture = await openStandInOwnerLifecycle(startClientFixture, fault, { queriesPerInterval: 5 });
            assert.ok(fixture.ownerHistory);
            await fixture.ownerHistory.enableQueryLimit?.();
            const { enableQueryLimit: _enable, ...ordinary } = fixture.ownerHistory;
            return { ...fixture, ownerHistory: ordinary };
          },
        },
      },
    });
    return outcome;
  } finally {
    await peer.close();
  }
}

test("7.21-21b passes when every grant is admitted in two successive intervals, with no quota control", async () => {
  const outcome = await quotaWithoutControl();
  assert.equal(outcome?.outcome, "pass", JSON.stringify(outcome));
  assert.ok(JSON.stringify(outcome).includes("interval after it"));
});

test("7.21-21b fails a server that is admitted in one interval and never admits the grant again", async () => {
  const outcome = await quotaWithoutControl("quota-never-resets");
  assert.equal(outcome?.outcome, "fail", JSON.stringify(outcome));
});

test("7.21-21b fails a server whose clients share one quota, with no quota control", async () => {
  const outcome = await quotaWithoutControl("share-lifecycle-query-quota");
  assert.equal(outcome?.outcome, "fail", JSON.stringify(outcome));
});
