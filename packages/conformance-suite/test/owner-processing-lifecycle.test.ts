// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import { startClientFixture } from "../src/harness/client-adapter.ts";
import type { TokenLifecycleFamily } from "../src/harness/families/tokens.ts";
import { openStandInOwnerLifecycle } from "../src/harness/standins/owner-lifecycle-adapter.ts";
import type { OwnerLifecycleFault } from "../src/harness/standins/owner-lifecycle-faults.ts";
import { FAMILY_CASES } from "../src/tests/family-registry.ts";
import { OWNER_ENDING_CASES, stopTimeWithinBound } from "../src/tests/owner-lifecycle-ending.ts";
import { endedProcessingIssuanceDecision, OWNER_PROCESSING_CASES } from "../src/tests/owner-processing-lifecycle.ts";
import { runLegacyFamilyAssertions } from "./legacy-outcome-kit.ts";
import "./real-time-case.ts";

const MISSING_REGISTRATION = /registered processing profile|published approval/u;
const UNQUALIFIED_VERIFIER = /independent verifier/u;
const scenarios = [...OWNER_PROCESSING_CASES, ...OWNER_ENDING_CASES];

/** P6-1 waits for a short grant to end, so its owner fixture runs on the machine's clock. Every other case keeps the held one. */
const tokensFor = (
  probe: (typeof scenarios)[number],
  standIn: TokenLifecycleFamily,
  fault?: OwnerLifecycleFault
): TokenLifecycleFamily =>
  probe.requirements.some(({ id }) => id === "P6-1")
    ? {
        ...standIn,
        openOwnerLifecycle: () => openStandInOwnerLifecycle(startClientFixture, fault, { realClock: true }),
      }
    : standIn;

const selected = (caseId: string, record: string) =>
  caseId === record || caseId.endsWith(`@${record}`) || caseId.startsWith(`${record}/`);

for (const [record, fault, sibling] of [
  ["7.18-28", "processing-outage-allows-use", "AS-43a"],
  ["AS-37b", "processing-after-ending", "P6-1"],
  ["AS-42f", "processing-after-erasure", "AS-37b"],
  ["P6-1", "processing-outlasts-expiry", "AS-37b"],
  ["RS-29a", "processing-permission-read", "P6-1"],
  ["RS-29a", "processing-credential-read", "P6-1"],
  ["AS-41b", "processing-omit-roster", "7.18-28"],
  ["AS-43a", "processing-omit-stop-time", "7.18-28"],
] as const satisfies readonly (readonly [string, OwnerLifecycleFault, string])[]) {
  test(`${record} detects ${fault} and preserves ${sibling}`, async (t) => {
    const peer = await startClientFixture();
    t.after(peer.close);
    let injected: OwnerLifecycleFault | undefined = "processing-clean";
    const run = async (id: string) => {
      const cases = scenarios.filter(({ requirements }) => requirements.some((requirement) => requirement.id === id));
      assert.ok(cases.length && cases.every((probe) => FAMILY_CASES.tokens?.includes(probe)));
      const results = await Promise.all(
        cases.map((probe) =>
          runLegacyFamilyAssertions(probe, { families: { tokens: tokensFor(probe, peer.tokenLifecycle, injected) } })
        )
      );
      return results.flat().filter(({ caseId }) => selected(caseId, id));
    };
    peer.tokenLifecycle.ownerLifecycleFault(injected);
    const clean = await run(record);
    assert.ok(clean.length > 0);
    for (const result of clean) {
      assert.equal(result.outcome, "pass", JSON.stringify(result));
    }
    injected = fault;
    peer.tokenLifecycle.ownerLifecycleFault(fault);
    const failed = await run(record);
    for (const result of failed) {
      // AS-41b is a Core statement: its departure is filed under the MUST that carries it (7.15-2, Core 1566).
      if (record === "AS-41b") {
        assert.equal(result.outcome, "not-verified", JSON.stringify(result));
        assert.equal("blockedBy" in result && result.blockedBy, "7.15-2", JSON.stringify(result));
      } else {
        assert.equal(result.outcome, "fail", JSON.stringify(result));
      }
    }
    for (const result of await run(sibling)) {
      assert.equal(result.outcome, "pass", JSON.stringify(result));
    }
  });
}

test("an empty processing advertisement distinguishes conditional, mixed, and unconditional duties", async (t) => {
  const peer = await startClientFixture();
  t.after(peer.close);
  const outcomes = (
    await Promise.all(
      OWNER_PROCESSING_CASES.map((probe) =>
        runLegacyFamilyAssertions(probe, { families: { tokens: tokensFor(probe, peer.tokenLifecycle) } })
      )
    )
  ).flat();
  for (const result of outcomes) {
    const [id] = result.caseId.split("/", 1);
    switch (id) {
      case "P6-1":
        assert.equal(result.outcome, "pass", JSON.stringify(result));
        assert.ok(result.evidence.some(({ source }) => source === "Core 1144 and 2660"));
        break;
      case "RS-29a":
        // Core 2552's condition: the issuer advertises no processing permission, so no processing authority exists to mistake for read authority.
        assert.equal(result.outcome, "not-applicable", JSON.stringify(result));
        assert.equal(result.condition.coreLine, 2552);
        break;
      default:
        assert.equal(result.outcome, "not-applicable", JSON.stringify(result));
        assert.ok([1650, 1652, 2553].includes(result.condition.coreLine));
    }
    // Every absence rests on the issuer's metadata reply, kept with the verdict.
    if (result.outcome === "not-applicable") {
      assert.ok(
        (result.exchanges ?? []).some(({ request, response }) => request.url.includes("oauth-authorization-server") && response.status === 200),
        JSON.stringify(result)
      );
    }
  }
});

test("an advertised profile needs actual issuance and a qualified independent verifier", async (t) => {
  const peer = await startClientFixture();
  t.after(peer.close);
  const [probe] = OWNER_PROCESSING_CASES;
  const standIn = peer.tokenLifecycle;
  const open = standIn.openOwnerLifecycle;
  assert.ok(probe && open);
  const { openOwnerLifecycle: _owner, ...discoveryOnly } = standIn;
  const [absent] = await runLegacyFamilyAssertions(probe, { families: { tokens: discoveryOnly } });
  assert.equal(absent?.outcome, "not-applicable", JSON.stringify(absent));

  standIn.ownerLifecycleFault("processing-clean");
  const run = (mode: "no-exchange" | "accepts-every-vector" | "forged-calibration") =>
    runLegacyFamilyAssertions(probe, {
      families: {
        tokens: {
          ...standIn,
          async openOwnerLifecycle() {
            const fixture = await open();
            const { openProcessingProfile: openProfile, ...base } = fixture;
            if (mode === "no-exchange") {
              return base;
            }
            assert.ok(openProfile);
            return {
              ...base,
              async openProcessingProfile(permission) {
                const profile = await openProfile(permission);
                assert.ok(profile);
                if (mode === "forged-calibration") {
                  return { ...profile, registration: { ...profile.registration } };
                }
                return {
                  ...profile,
                  verifier: {
                    ...profile.verifier,
                    verify: (_token, _key, expected, at) =>
                      Promise.resolve({ ...expected, issuedAt: at, expiresAt: at + profile.registration.cessationMs }),
                  },
                };
              },
            };
          },
        },
      },
    });
  for (const mode of ["no-exchange", "accepts-every-vector", "forged-calibration"] as const) {
    // biome-ignore lint/performance/noAwaitInLoops: Each adapter mode owns its disposable owner and issuer.
    const [result] = await run(mode);
    assert.equal(result?.outcome, "not-verified", JSON.stringify(result));
    assert.equal(result.cause, "target");
    assert.match(result.missingInput, mode === "accepts-every-vector" ? UNQUALIFIED_VERIFIER : MISSING_REGISTRATION);
  }
});

test("AS-43a accepts any displayed stop time up to the profile's bound and refuses later or unreadable ones", () => {
  const bound = "2026-01-01T01:00:00.000Z";
  assert.equal(stopTimeWithinBound(bound, bound), true);
  assert.equal(stopTimeWithinBound("2026-01-01T00:30:00.000Z", bound), true);
  assert.equal(stopTimeWithinBound("2026-01-01T01:00:00.001Z", bound), false);
  assert.equal(stopTimeWithinBound(undefined, bound), false);
  assert.equal(stopTimeWithinBound("not a time", bound), false);
});

test("an ended grant earns no proof from a transient or unclassified processing reply", () => {
  assert.equal(endedProcessingIssuanceDecision(false, 429, true, false), "unverified");
  assert.equal(endedProcessingIssuanceDecision(false, 503, false, false), "unverified");
  assert.equal(endedProcessingIssuanceDecision(true, 200, false, false), "unverified");
  assert.equal(endedProcessingIssuanceDecision(true, 403, true, false), "refused");
  assert.equal(endedProcessingIssuanceDecision(true, 200, false, true), "issued");
});
