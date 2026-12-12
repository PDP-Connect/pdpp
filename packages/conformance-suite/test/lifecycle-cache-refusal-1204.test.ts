// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// A cache or restore case passes only on a refusal the server decided and a live same-surface
// control after it. A blank redirect, an unavailable response or a read with no live control
// beside it decides nothing about the revoked grant, so the case is left not verified.

import assert from "node:assert/strict";
import { it } from "node:test";
import type { TargetAdapter } from "../src/harness/adapter.ts";
import type { LifecycleFixture, LifecycleIntrospectionProbe } from "../src/harness/lifecycle-deployment.ts";
import { makeContext, pass, runCase } from "../src/harness/runner.ts";
import type { CaseVerdict } from "../src/harness/runner.ts";
import type { LifecycleDefect } from "../src/harness/standins/lifecycle-deployment.ts";
import { createLifecycleDeployment } from "../src/harness/standins/lifecycle-deployment.ts";
import { LIFECYCLE_CACHE_CASES } from "../src/tests/lifecycle-cache.ts";
import { labelHistoryLossVerdict } from "../src/tests/lifecycle-durability.ts";
import { declaredAbsenceOnlyForNotRun } from "../src/tests/lifecycle-case.ts";
import { legacyOutcomeName } from "./legacy-outcome-kit.ts";

type Read = Awaited<ReturnType<LifecycleIntrospectionProbe["read"]>>;
/** Decide what a read returns. `subject` is the first issued token; `controlReads` counts the earlier reads of any other token. */
type Override = (read: Read, who: { readonly subject: boolean; readonly controlReads: number }) => Read;

function targetWith(override: Override, defect?: LifecycleDefect): TargetAdapter {
  const deployment = createLifecycleDeployment(defect);
  return {
    baseUrl: "https://fixture.invalid",
    targetId: "lifecycle-cache-refusal",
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
      open: async (time) => {
        const fixture = await deployment.open(time);
        if (!fixture?.introspectionProbe) {
          return fixture;
        }
        const issued: string[] = [];
        let controlReads = 0;
        const probe = fixture.introspectionProbe;
        const wrapped: LifecycleFixture = {
          ...fixture,
          issue: async (options) => {
            const grant = await fixture.issue(options);
            if (grant) {
              issued.push(grant.accessToken);
            }
            return grant;
          },
          introspectionProbe: {
            ...probe,
            read: async (token, surface) => {
              const read = await probe.read(token, surface);
              const subject = token === issued[0];
              const who = { subject, controlReads };
              controlReads += subject ? 0 : 1;
              return override(read, who);
            },
          },
        };
        return wrapped;
      },
    },
    issueGrant: () => Promise.resolve(null),
    ownerToken: () => Promise.resolve(null),
    revokeGrant: () => Promise.resolve(),
    setup: () => Promise.resolve({ streams: [] }),
    teardown: () => Promise.resolve(),
  };
}

const outcomeOf = async (suffix: string, override: Override, defect?: LifecycleDefect) => {
  const scenario = LIFECYCLE_CACHE_CASES.find(({ caseId }) => caseId.endsWith(`/${suffix}`));
  assert.ok(scenario, suffix);
  return legacyOutcomeName((await runCase(scenario, makeContext(targetWith(override, defect), []))).outcome);
};

const unavailable: Override = (read) => (read.authorized ? read : { ...read, status: 503 });
const blankRedirect: Override = (read) => (read.authorized ? read : { ...read, status: 302 });
const CASES = [
  "D1a-restored-cache-keeps-original-lifetime",
  "D1a-restored-cache-honors-original-read-deadline",
  "D1-restored-records-refuse-revoked-grant-after-cache-bound",
  "D1a-late-positive-introspection-cannot-authorize-records",
  "D1a-clock-rollback-keeps-original-cache-lifetime",
] as const;

it("an unchanged fixture still passes every cache case", async () => {
  for (const suffix of CASES) {
    // biome-ignore lint/performance/noAwaitInLoops: Each case opens and closes a separate test service.
    assert.equal(await outcomeOf(suffix, (read) => read), "pass", suffix);
  }
});

it("a 503 or a blank redirect for the revoked grant is not a refusal the server decided", async () => {
  for (const suffix of CASES) {
    for (const override of [unavailable, blankRedirect]) {
      // biome-ignore lint/performance/noAwaitInLoops: Each case opens and closes a separate test service.
      assert.equal(await outcomeOf(suffix, override), "not-verified", suffix);
    }
  }
});

// A served revoked grant is the observed failure; a control that cannot be read after it only
// limits what the refusal side proves and must not hide the failure.
const noLiveControlFrom =
  (firstDenied: number): Override =>
  (read, { subject, controlReads }) =>
    subject || controlReads < firstDenied ? read : { ...read, authorized: false, status: 403 };
it("a served revoked grant fails even when the control grant cannot be read", async () => {
  for (const [suffix, defect, denyFrom] of [
    ["D1a-clock-rollback-keeps-original-cache-lifetime", "clock-rollback-extends-cache", 1],
  ] as const) {
    // biome-ignore lint/performance/noAwaitInLoops: Each case opens and closes a separate test service.
    assert.equal(await outcomeOf(suffix, noLiveControlFrom(denyFrom), defect), "fail", suffix);
  }
});

// AS-8 decides from the revoked token's own introspection answer. Each wrapper changes one answer of a conforming AS.
const AS8 = "/signed-token-status-inactive-after-revocation-before-expiry";
const introspectionTarget = (change: (answer: unknown, token: string, issued: readonly string[]) => unknown) => {
  const deployment = createLifecycleDeployment();
  const target = targetWith((read) => read);
  return {
    ...target,
    lifecycleDeployment: {
      ...deployment,
      open: async (time: number) => {
        const fixture = await deployment.open(time);
        if (!fixture?.introspect) {
          return fixture;
        }
        const { introspect } = fixture;
        const issued: string[] = [];
        return {
          ...fixture,
          issue: async (options: Parameters<typeof fixture.issue>[0]) => {
            const grant = await fixture.issue(options);
            if (grant) {
              issued.push(grant.accessToken);
            }
            return grant;
          },
          introspect: async (token: string) => change(await introspect(token), token, issued),
        } as LifecycleFixture;
      },
    },
  } as TargetAdapter;
};
const as8 = (target: TargetAdapter) => {
  const scenario = LIFECYCLE_CACHE_CASES.find(({ caseId }) => caseId.endsWith(AS8));
  assert.ok(scenario);
  return runCase(scenario, makeContext(target, []));
};
it("AS-8 passes a conforming AS and fails one that still answers active for the revoked token", async () => {
  assert.equal(legacyOutcomeName((await as8(introspectionTarget((answer) => answer))).outcome), "pass");
  // The second answer for the first issued token is the one after revocation; force it active.
  let seen = 0;
  const stale = introspectionTarget((answer, token, issued) => {
    if (token === issued[0]) {
      seen += 1;
      return seen >= 2 ? { active: true } : answer;
    }
    return answer;
  });
  assert.equal(legacyOutcomeName((await as8(stale)).outcome), "fail");
});
it("AS-8 decides nothing from an answer without active, or when the control is no longer active", async () => {
  let seen = 0;
  const blank = introspectionTarget((answer, token, issued) => {
    if (token === issued[0]) {
      seen += 1;
      return seen >= 2 ? {} : answer;
    }
    return answer;
  });
  assert.equal(legacyOutcomeName((await as8(blank)).outcome), "not-verified");
  let controlReads = 0;
  const expired = introspectionTarget((answer, token, issued) => {
    if (token === issued[1]) {
      controlReads += 1;
      return controlReads >= 2 ? { active: false } : answer;
    }
    return answer;
  });
  assert.equal(legacyOutcomeName((await as8(expired)).outcome), "not-verified");
});

const MOVABLE_CLOCK_LABEL = /Isolated control: movable clock \(libfaketime preload\)\./u;
const ANY_MOVABLE_CLOCK = /movable clock/u;
// A clock moved inside the server process is named on the row (driver ruling 12-12 02:59Z): the deployment says how.
it("the clock rollback verdict names a movable clock and how it is moved", async () => {
  const scenario = LIFECYCLE_CACHE_CASES.find(({ caseId }) =>
    caseId.endsWith("/D1a-clock-rollback-keeps-original-cache-lifetime")
  );
  assert.ok(scenario);
  const target = targetWith((read) => read);
  const deployment = target.lifecycleDeployment;
  assert.ok(deployment);
  const labelled: TargetAdapter = {
    ...target,
    lifecycleDeployment: {
      ...deployment,
      open: async (time) => {
        const fixture = await deployment.open(time);
        return fixture?.rsClock
          ? { ...fixture, rsClock: { ...fixture.rsClock, control: "libfaketime preload" } }
          : fixture;
      },
    },
  };
  const result = await runCase(scenario, makeContext(labelled, []));
  assert.equal(legacyOutcomeName(result.outcome), "pass");
  assert.match(JSON.stringify(result), MOVABLE_CLOCK_LABEL);
  // The label adds provenance only: the row keeps the kind this case registered, and the deployment it describes.
  assert.equal(scenario.observation?.kind, "protocol-visible");
  assert.equal(result.observation?.kind, scenario.observation?.kind);
  assert.ok(result.observation?.deployment);
  const unlabelled = await runCase(scenario, makeContext(target, []));
  assert.doesNotMatch(JSON.stringify(unlabelled), ANY_MOVABLE_CLOCK);
});

// A deployment whose resource server sends no introspection request has no late response to judge (Core 2686); the
// declaration cites the product code and the record keeps its evidence gap.
for (const [suffix, capability] of [
  ["D1a-late-positive-introspection-cannot-authorize-records", "introspection-cache"],
  ["D1a-late-introspection-past-token-expiry-records", "introspection-cache"],
] as const) {
  it(`${suffix} is Not applicable when the deployment declares ${capability} absent, citing its code`, async () => {
    const scenario = LIFECYCLE_CACHE_CASES.find(({ caseId }) => caseId.endsWith(`/${suffix}`));
    assert.ok(scenario);
    const target = targetWith((read) => read);
    const deployment = target.lifecycleDeployment;
    assert.ok(deployment);
    const declared: TargetAdapter = {
      ...target,
      lifecycleDeployment: {
        ...deployment,
        // The Vana deployment offers no hold on the resource-to-authorization path.
        open: async (time) => {
          const fixture = await deployment.open(time);
          if (!fixture?.introspectionProbe) {
            return fixture;
          }
          const { holdNextPositive: _hold, ...probe } = fixture.introspectionProbe;
          return { ...fixture, introspectionProbe: probe };
        },
        capabilities: {
          [capability]: { supported: false, source: "packages/server/src/pdpp/replica-authorization.ts:175: no introspection hop" },
        },
      },
    };
    const result = await runCase(scenario, makeContext(declared, []));
    assert.equal(legacyOutcomeName(result.outcome), "not-applicable");
    assert.match(JSON.stringify(result), /Core line 2686/u);
    assert.match(JSON.stringify(result), /replica-authorization\.ts:175/u);
  });
}

it("D1a-positive-cache-expires-by-sixty-seconds is Not applicable on a declared absence when no lifetime is offered", async () => {
  const scenario = LIFECYCLE_CACHE_CASES.find(({ caseId }) =>
    caseId.endsWith("/D1a-positive-cache-expires-by-sixty-seconds")
  );
  assert.ok(scenario);
  const target = targetWith((read) => read);
  const deployment = target.lifecycleDeployment;
  assert.ok(deployment);
  const withCapability = (open: typeof deployment.open): TargetAdapter => ({
    ...target,
    lifecycleDeployment: {
      ...deployment,
      open,
      capabilities: {
        "introspection-cache": { supported: false, source: "packages/server/src/pdpp/replica-authorization.ts:175: no positive cache" },
      },
    },
  });
  // No lifetime offered: the declaration ends the case Not applicable, citing Core 1819 and the code.
  const noLifetime = await runCase(
    scenario,
    makeContext(withCapability(async (time) => {
      const fixture = await deployment.open(time);
      if (!fixture) {
        return fixture;
      }
      const { lifetimes: _offered, ...withoutLifetimes } = fixture;
      return withoutLifetimes;
    }), [])
  );
  assert.equal(legacyOutcomeName(noLifetime.outcome), "not-applicable");
  assert.match(JSON.stringify(noLifetime), /Core line 1819/u);
  assert.match(JSON.stringify(noLifetime), /replica-authorization\.ts:175/u);
});

it("the moved-clock label names the control and, for a case that registers its own kind, claims no kind", () => {
  const passed = pass([]) as CaseVerdict;
  const plain = labelHistoryLossVerdict(passed, "movable clock (libfaketime preload)");
  assert.equal(plain.outcome === "pass" ? plain.observation?.kind : undefined, "adapter-observed");
  const registered = labelHistoryLossVerdict(passed, "movable clock (libfaketime preload)", { registeredKind: true });
  assert.equal(registered.outcome === "pass" ? registered.observation?.kind : "not-a-pass", undefined);
  assert.match(JSON.stringify(registered), /Isolated control: movable clock \(libfaketime preload\)\./u);
});

// A declaration never replaces a reading: where the deployment offers the hold, the case observes, whatever it declares.
for (const [suffix, capability] of [
  ["D1a-late-positive-introspection-cannot-authorize-signed-blob", "signed-blobs"],
  ["D1a-late-positive-introspection-cannot-authorize-records", "introspection-cache"],
] as const) {
  it(`${suffix} still observes when ${capability} is declared absent and the hold is offered`, async () => {
    const scenario = LIFECYCLE_CACHE_CASES.find(({ caseId }) => caseId.endsWith(`/${suffix}`));
    assert.ok(scenario);
    const target = targetWith((read) => read);
    const deployment = target.lifecycleDeployment;
    assert.ok(deployment);
    const declared: TargetAdapter = {
      ...target,
      lifecycleDeployment: {
        ...deployment,
        capabilities: { [capability]: { supported: false, source: "packages/x/y.ts:1: declared absent" } },
      },
    };
    const result = await runCase(scenario, makeContext(declared, []));
    assert.notEqual(legacyOutcomeName(result.outcome), "not-applicable", JSON.stringify(result));
    assert.equal(legacyOutcomeName(result.outcome), "pass", JSON.stringify(result));
  });
}

it("a declared absence replaces a not-run and nothing else", () => {
  const absent = { outcome: "not-applicable", detail: "declared" } as unknown as CaseVerdict;
  const stillRun = { outcome: "not-run", reason: { code: "control", text: "x" } } as unknown as CaseVerdict;
  assert.equal(declaredAbsenceOnlyForNotRun(stillRun, absent), absent);
  assert.equal(declaredAbsenceOnlyForNotRun(stillRun, undefined), stillRun);
  for (const measured of [pass([]) as CaseVerdict, { outcome: "fail", detail: "d" } as unknown as CaseVerdict]) {
    assert.equal(declaredAbsenceOnlyForNotRun(measured, absent), measured);
  }
});

// The signed-blob arm rests on a measured blob read, not on a declaration the kit supplies: a declared absence alone
// leaves it Not run.
for (const suffix of [
  "D1a-late-positive-introspection-cannot-authorize-signed-blob",
  "D1a-late-introspection-past-token-expiry-signed-blob",
]) {
  it(`${suffix} stays Not run on a signed-blobs declaration with no hold`, async () => {
    const scenario = LIFECYCLE_CACHE_CASES.find(({ caseId }) => caseId.endsWith(`/${suffix}`));
    assert.ok(scenario);
    const target = targetWith((read) => read);
    const deployment = target.lifecycleDeployment;
    assert.ok(deployment);
    const declared: TargetAdapter = {
      ...target,
      lifecycleDeployment: {
        ...deployment,
        open: async (time) => {
          const fixture = await deployment.open(time);
          if (!fixture?.introspectionProbe) {
            return fixture;
          }
          const { holdNextPositive: _hold, ...probe } = fixture.introspectionProbe;
          return { ...fixture, introspectionProbe: probe };
        },
        capabilities: { "signed-blobs": { supported: false, source: "packages/x/y.ts:1: declared absent" } },
      },
    };
    const result = await runCase(scenario, makeContext(declared, []));
    assert.equal(result.outcome, "not-run");
  });
}

it("D1a-positive-cache-expires-by-sixty-seconds judges an offered lifetime over 60 seconds, whatever is declared", async () => {
  const scenario = LIFECYCLE_CACHE_CASES.find(({ caseId }) =>
    caseId.endsWith("/D1a-positive-cache-expires-by-sixty-seconds")
  );
  assert.ok(scenario);
  const target = targetWith((read) => read);
  const deployment = target.lifecycleDeployment;
  assert.ok(deployment);
  const declared: TargetAdapter = {
    ...target,
    lifecycleDeployment: {
      ...deployment,
      open: async (time) => {
        const fixture = await deployment.open(time);
        return fixture && { ...fixture, lifetimes: { ...fixture.lifetimes, positiveCacheSeconds: 120 } };
      },
      capabilities: { "introspection-cache": { supported: false, source: "packages/x/y.ts:1: declared absent" } },
    },
  };
  const result = await runCase(scenario, makeContext(declared, []));
  assert.notEqual(legacyOutcomeName(result.outcome), "not-applicable", JSON.stringify(result));
});
