// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The lifecycle cases on a product that runs on its real clock (the kit refuses the fixed T0), and the cases that end
// Not applicable only on a declared absence plus the product's own metadata.

import assert from "node:assert/strict";
import { it } from "node:test";
import type { TargetAdapter } from "../src/harness/adapter.ts";
import { stop } from "../src/harness/case-stop.ts";
import type { LifecycleFixture } from "../src/harness/lifecycle-deployment.ts";
import type { ConformanceCase } from "../src/harness/runner.ts";
import { advance, lifecycleClock } from "../src/tests/lifecycle-clock.ts";
import { LIFECYCLE_DURABILITY_CASES } from "../src/tests/lifecycle-durability.ts";
import { LIFECYCLE_ERASURE_EVIDENCE_CASES } from "../src/tests/lifecycle-erasure-evidence.ts";
import { LIFECYCLE_ORDERING_CASES } from "../src/tests/lifecycle-ordering.ts";
import { LIFECYCLE_RECORDED_EVENT_CASES } from "../src/tests/lifecycle-recorded-events.ts";
import { LIFECYCLE_REVOCATION_CASES } from "../src/tests/lifecycle-revocation.ts";
import { json, lifecycleTarget, runWithWireEdit, unchanged } from "./fixtures/lifecycle-target.ts";

const ALL = [
  ...LIFECYCLE_ORDERING_CASES,
  ...LIFECYCLE_DURABILITY_CASES,
  ...LIFECYCLE_REVOCATION_CASES,
  ...LIFECYCLE_RECORDED_EVENT_CASES,
  ...LIFECYCLE_ERASURE_EVIDENCE_CASES,
];
const find = (suffix: string): ConformanceCase => {
  const found = ALL.find(({ caseId }) => caseId.endsWith(`/${suffix}`));
  assert.ok(found, suffix);
  return found;
};

/** The stand-in behind the kit's refusal: an instant before the fixture opened is a control stop, a later one a real wait. */
const realClockTarget = (): TargetAdapter => {
  let openedAt = 0;
  return lifecycleTarget((fixture: LifecycleFixture) => {
    openedAt = Date.now();
    // A kit on the real clock has no earlier time; the stand-in follows the wall clock from here, as the product does.
    void fixture.advanceTo(openedAt);
    return {
      advanceTo: async (at) => {
        if (at < openedAt) {
          throw stop.control("lifecycleDeployment.open.advanceTo", "The product runs on its real clock.");
        }
        await fixture.advanceTo(at);
      },
    };
  });
};

const declared = (target: TargetAdapter, capabilities: Record<string, { supported: boolean; source: string }>) => ({
  ...target,
  lifecycleDeployment: { ...(target.lifecycleDeployment as NonNullable<TargetAdapter["lifecycleDeployment"]>), capabilities },
});

it("the clock probe selects the virtual path on a kit that moves a clock and the real path on one that refuses the fixed T0", async () => {
  const virtual = await lifecycleTarget().lifecycleDeployment?.open(0);
  assert.ok(virtual);
  assert.equal((await lifecycleClock(virtual)).real, false);
  await virtual.close();
  const real = await realClockTarget().lifecycleDeployment?.open(0);
  assert.ok(real);
  const clock = await lifecycleClock(real);
  assert.equal(clock.real, true);
  assert.ok(Math.abs(clock.T0 - Date.now()) < 5000);
  await real.close();
});

it("a real wait longer than the run allows ends Not run naming the wait", async () => {
  const real = await realClockTarget().lifecycleDeployment?.open(0);
  assert.ok(real);
  const clock = await lifecycleClock(real);
  await assert.rejects(
    advance(real, clock, Date.now() + 31 * 60_000),
    (error: unknown) => (error as { outcome?: { reason?: { code?: string } } }).outcome?.reason?.code === "input:real-wait"
  );
  await real.close();
});

for (const suffix of [
  "assessment-computation-uses-latest-acknowledged-event",
  "pending-lifecycle-write-rechecks-ordered-authority",
  "D4-history-loss-pends-owner-action-and-fails-closed",
  "terminal-currency-evidence-failure-prevents-acknowledgement",
  "P4-revocation-completes-after-durable-request-crash",
]) {
  it(`${suffix} decides on the product's real clock`, async () => {
    const result = await runWithWireEdit(find(suffix), realClockTarget(), unchanged);
    assert.equal(result.outcome, "pass", result.detail ?? "");
  });
}

const noPackageEndpoint = async (request: { url: string }, forward: () => Promise<Response>) => {
  if (!request.url.includes(".well-known")) {
    return null;
  }
  const real = await forward();
  const body = (await real.json()) as Record<string, unknown>;
  Reflect.deleteProperty(body, "pdpp_package_disconnect_endpoint");
  return json(real.status, body);
};
const NO_PACKAGES = { packages: { supported: false, source: "packages/core/src/pdpp-http/pdpp-auth.ts:1098: one grant per authorization" } } as const;

it("a package scenario is Not applicable only when the declaration and the AS metadata both show no packages", async () => {
  const partial = find("P1a-partial-package-delete-preserves-recorded-clocks");
  const absent = await runWithWireEdit(partial, declared(lifecycleTarget(), NO_PACKAGES), noPackageEndpoint);
  assert.equal(absent.outcome, "not-applicable", absent.detail ?? "");
  assert.match(JSON.stringify(absent), /1987/u);
  // Core 1827 binds any several-grant action, so the two records are not made inapplicable by the absence of packages.
  const records = absent as unknown as { byRecord?: Record<string, { outcome?: string }> };
  assert.equal(records.byRecord?.["7.23-27"]?.outcome, "not-run");
  assert.equal(records.byRecord?.["7.23-28"]?.outcome, "not-run");
  const contradicted = await runWithWireEdit(partial, declared(lifecycleTarget(), NO_PACKAGES), unchanged);
  assert.equal(contradicted.outcome, "not-run", contradicted.detail ?? "");
});

for (const [feature, line, suffixes] of [
  ["lifecycle-compaction", 1829, ["compaction-preserves-unresolved-erasure-and-recovery-bindings", "resolved-compaction-preserves-rollback-enforcement"]],
] as const) {
  it(`${feature} declared absent with its product code ends the cases that need it Not applicable (Core ${line})`, async () => {
    const capabilities = { [feature]: { supported: false, source: "packages/server/src/pdpp/replica-authorization.ts:180-185" } };
    for (const suffix of suffixes) {
      // biome-ignore lint/performance/noAwaitInLoops: each run opens and closes its own stand-in.
      const result = await runWithWireEdit(find(suffix), declared(lifecycleTarget(), capabilities), unchanged);
      assert.equal(result.outcome, "not-applicable", `${suffix}: ${result.detail ?? ""}`);
      assert.match(JSON.stringify(result), new RegExp(String(line), "u"));
    }
  });
}

// No record these cases decide is conditioned only on a replica (Core 1816-1823, 2685: "a replica or restored store",
// "a restore or failover", the introspection cache, currency). A declaration that no replica exists therefore decides
// nothing: each case still measures what the deployment's controls let it measure.
it("lifecycle-replica declared absent decides none of the replica cases", async () => {
  const capabilities = { "lifecycle-replica": { supported: false, source: "packages/server/src/pdpp/replica-authorization.ts:180-185" } };
  for (const suffix of [
    "D1-stale-replica-never-promotes-obsolete-advance-election",
    "D1-in-flight-introspection-rechecks-history-at-takeover",
    "P4-family-delete-survives-takeover-and-reopen",
  ]) {
    // biome-ignore lint/performance/noAwaitInLoops: each run opens and closes its own stand-in.
    const result = await runWithWireEdit(find(suffix), declared(lifecycleTarget(), capabilities), unchanged);
    assert.equal(result.outcome, "pass", `${suffix}: ${result.detail ?? ""}`);
  }
});

// Since b73a0ec66e the terminal-record case does not need compaction: Core 1829 makes compaction optional and the kept
// record is the same either way, so a server that declares no compaction still has its terminal record judged.
it("lifecycle-compaction declared absent leaves the terminal-record case judged (Core 1829)", async () => {
  const capabilities = { "lifecycle-compaction": { supported: false, source: "packages/server/src/pdpp/replica-authorization.ts:180-185" } };
  const result = await runWithWireEdit(find("terminal-record-omits-deleted-source-value"), declared(lifecycleTarget(), capabilities), unchanged);
  assert.equal(result.outcome, "pass", result.detail ?? "");
});
