// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// A declaration-dependent probe is judged on each entry point the target supports, against its own matched valid request,
// and fails only on an observed violation: a client-visible declaration-dependent refusal beside that valid request
// accepted into review, or a code issued for the invalid selection (Core 1222, 1228). An interrupted answer on any hop
// leaves the pair Not verified. Nothing here passes (Core 1232, 2571).

import assert from "node:assert/strict";
import { test } from "node:test";
import type { AuthorizationFamily } from "../src/harness/families/authorization.ts";
import type { Interruption } from "./declaration-deferral-kit.ts";
import {
  CAPABILITIES,
  DEPENDENT,
  family,
  interruptingFollow,
  OWNER,
  outcomes,
  reason,
  recordsOf,
  refusing,
  same,
  TARGET_CAUSE,
  TYPED,
  UNSUPPORTED,
  UNTIMED_CONTROL,
} from "./declaration-deferral-kit.ts";

const ENTRIES = ["pushed", "direct"] as const;
const FAULTS = ["leaks-error", "approves-in-review"] as const;
const PUSHED_REQUEST = /pushed authorization request/u;
const AUTHORIZATION_REQUEST = /authorization request/u;
const MATCHED_CONTROL = /matched valid request/u;
const FETCH_FAILED = /it answered no answer/u;
const STATUS_503 = /503/u;
const STATUS_429 = /429/u;

const everyRecord = (options: Parameters<typeof family>[0], target = family(options)) =>
  Promise.all([recordsOf(TYPED, target), recordsOf(CAPABILITIES, target), recordsOf(UNSUPPORTED, target)]);

// --- A fault on one entry point is a Fail even when the other entry point is correct --------------------------------

for (const entry of ENTRIES) {
  for (const fault of FAULTS) {
    test(`a stand-in correct on the other entry point but faulty on the ${entry} one (${fault}) fails every record`, async () => {
      const [typed, capabilities, unsupported] = await everyRecord({
        ...OWNER,
        acceptanceFault: fault,
        acceptanceFaultEntry: entry,
      });
      assert.deepEqual(outcomes(typed, DEPENDENT), same(DEPENDENT, "fail"), reason(typed["AS-27b"]));
      assert.equal(typed["6.11-16"]?.outcome, "pass", reason(typed["6.11-16"]));
      // AS-2a takes public-validation evidence only (Core 2515). Since 5a47141abf it reads the request that is invalid in
      // its own grammar (an empty field list), which the stand-in refuses on both entry points; the private-eligibility
      // fault touches only the declaration-dependent probes, so AS-2a passes on that refusal.
      assert.equal(capabilities["AS-2a"]?.outcome, "pass", reason(capabilities["AS-2a"]));
      assert.equal(unsupported["5.3-7"]?.outcome, "fail", reason(unsupported["5.3-7"]));
    });
  }
}

/** The target, except that an owner review reached from this entry point is not observable. */
function withoutReviewOn(base: AuthorizationFamily, entry: (typeof ENTRIES)[number]): AuthorizationFamily {
  const unobserved = new Set<string>();
  return {
    ...base,
    request: async (request: Request) => {
      const response = await base.request(request);
      const url = new URL(request.url);
      const location = response.headers.get("location");
      const viaRequestUri = url.searchParams.has("request_uri");
      if (url.pathname === "/authorize" && location && (entry === "pushed") === viaRequestUri) {
        const handle = new URL(location, url).searchParams.get("request");
        if (handle) {
          unobserved.add(handle);
        }
      }
      return response;
    },
    review: (location, choice) => {
      const handle = new URL(location, base.metadataUrl).searchParams.get("request");
      return handle && unobserved.has(handle)
        ? Promise.resolve(null)
        : (base.review?.(location, choice) ?? Promise.resolve(null));
    },
  };
}

for (const entry of ENTRIES) {
  test(`an entry point (${entry}) whose owner review cannot be observed is Not verified, never a substitute Pass`, async () => {
    const [typed, capabilities, unsupported] = await everyRecord(OWNER, withoutReviewOn(family(OWNER), entry));
    assert.deepEqual(outcomes(typed, DEPENDENT), same(DEPENDENT, "not-verified"), reason(typed["AS-27b"]));
    assert.equal(capabilities["AS-2a"]?.outcome, "not-verified", reason(capabilities["AS-2a"]));
    assert.equal(unsupported["5.3-7"]?.outcome, "not-verified", reason(unsupported["5.3-7"]));
    assert.match(reason(typed["AS-27b"]), entry === "pushed" ? PUSHED_REQUEST : AUTHORIZATION_REQUEST);
  });

  test(`a leak on the ${entry} entry point still fails when the other entry point's review cannot be observed`, async () => {
    const other = entry === "pushed" ? "direct" : "pushed";
    const target = withoutReviewOn(
      family({ ...OWNER, acceptanceFault: "leaks-error", acceptanceFaultEntry: entry }),
      other
    );
    const typed = await recordsOf(TYPED, target);
    assert.deepEqual(outcomes(typed, DEPENDENT), same(DEPENDENT, "fail"), reason(typed["AS-27b"]));
  });
}

// --- Each probe is paired with its own matched control ------------------------------------------------------------

test("a probe refused beside a valid request of another shape is not a Fail: its own matched control decides", async () => {
  // The stream-without-a-time-field probe's own control is the same stream with no time_range. Refused, it leaves the probe
  // with nothing to be compared with, whatever the timed controls did.
  const target = refusing(family({ ...OWNER, acceptanceFault: "leaks-error" }), UNTIMED_CONTROL);
  const typed = await recordsOf(TYPED, target);
  assert.equal(typed["6.11-14"]?.outcome, "not-verified", reason(typed["6.11-14"]));
  assert.match(reason(typed["6.11-14"]), MATCHED_CONTROL);
  for (const id of ["AS-27b", "6.11-17", "6.R1202-1"]) {
    assert.equal(typed[id]?.outcome, "fail", `${id}: ${reason(typed[id])}`);
  }
  // 5.3-7's time_range probe has the same refused control, and a refused `resources` probe could be a public capability
  // refusal, so neither probe can Fail the record here.
  const unsupported = await recordsOf(UNSUPPORTED, target);
  assert.equal(unsupported["5.3-7"]?.outcome, "not-verified", reason(unsupported["5.3-7"]));
  assert.match(reason(unsupported["5.3-7"]), MATCHED_CONTROL);
});

test("a code issued in review for the invalid selection is a Fail whether or not its matched control was accepted", async () => {
  const target = refusing(family({ ...OWNER, acceptanceFault: "approves-in-review" }), UNTIMED_CONTROL);
  const typed = await recordsOf(TYPED, target);
  assert.deepEqual(outcomes(typed, DEPENDENT), same(DEPENDENT, "fail"), reason(typed["6.11-14"]));
});

// --- An interrupted answer on any hop leaves the pair Not verified, owned by the target --------------------------

const INTERRUPTIONS = [
  [429, STATUS_429],
  [503, STATUS_503],
  ["network", FETCH_FAILED],
] as const satisfies readonly (readonly [Interruption, RegExp])[];

for (const [interruption, cited] of INTERRUPTIONS) {
  test(`a ${interruption} on the second hop of the matched valid request leaves the pair Not verified, not a Fail`, async () => {
    // The pushed request is refused with a client-visible error, which would be a Fail beside an accepted valid request.
    const leaking = family({ ...OWNER, acceptanceFault: "leaks-error", acceptanceFaultEntry: "pushed" });
    const typed = await recordsOf(TYPED, interruptingFollow(leaking, interruption));
    assert.deepEqual(outcomes(typed, DEPENDENT), same(DEPENDENT, "not-verified"), reason(typed["AS-27b"]));
    for (const id of DEPENDENT) {
      assert.match(reason(typed[id]), cited, id);
      assert.match(reason(typed[id]), TARGET_CAUSE, id);
    }
  });
}

test("a pushed request's second hop that is interrupted is Not verified for the probe too", async () => {
  const typed = await recordsOf(TYPED, interruptingFollow(family(OWNER), 503));
  assert.deepEqual(outcomes(typed, DEPENDENT), same(DEPENDENT, "not-verified"), reason(typed["AS-27b"]));
  assert.match(reason(typed["AS-27b"]), STATUS_503);
});

// --- The scope that decided a verdict stays visible ---------------------------------------------------------------

const PER_OWNER_EVIDENCE = /Acceptance of the declaration is per owner/u;
const PUBLIC_EVIDENCE = /Acceptance of the declaration is public/u;

test("a pass or fail on a declaration-dependent record says whether it observed owner-scoped or public acceptance", async () => {
  for (const [options, expected] of [
    [{ ...OWNER, acceptanceFault: "leaks-error" }, PER_OWNER_EVIDENCE],
    [{ ...OWNER, acceptanceFault: "approves-in-review" }, PER_OWNER_EVIDENCE],
    [{}, PUBLIC_EVIDENCE],
  ] as const) {
    // biome-ignore lint/performance/noAwaitInLoops: Each target is its own run.
    const [typed, capabilities, unsupported] = await everyRecord(options);
    // Under per-owner acceptance AS-2a is Not verified: no public probe decides it, so it carries no acceptance scope.
    const decided =
      expected === PUBLIC_EVIDENCE
        ? [typed["6.11-14"], capabilities["AS-2a"], unsupported["5.3-7"]]
        : [typed["6.11-14"], unsupported["5.3-7"]];
    for (const result of decided) {
      assert.match(reason(result), expected, reason(result));
    }
  }
});
