// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import { isUndecided, legacyOutcomeName } from "../src/harness/runner.ts";
import { legacyUndecided } from "../src/report/interim-legacy.ts";
import { FAMILY_CASES } from "../src/tests/family-registry.ts";
import { lateCompletionScenario } from "../src/tests/held-data-pass-through.ts";
import { carriedValues } from "../src/tests/record-continuation.ts";
import { behind } from "./fixtures/resource-front.ts";
import { runLegacyFamilyCase } from "./legacy-outcome-kit.ts";

test("short sampled record ids are recognized in a position pair, in any standard encoding", () => {
  const witness = "n1";
  for (const readable of [`${witness}_17`, `${witness}-2`, `${witness}/9`, `17_${witness}`, `3-${witness}`]) {
    for (const encoding of ["base64", "base64url", "hex"] as const) {
      assert.deepEqual(
        carriedValues(Buffer.from(readable).toString(encoding), [witness]),
        [witness],
        `${readable} as ${encoding}`
      );
    }
    assert.deepEqual(carriedValues(readable, [witness]), [witness], readable);
  }
});

test("a short sampled record id inside opaque token text is not a disclosure", () => {
  for (const token of ["unrelated_n1_17_suffix", "xn1_17", "n1_17x", "n117", "Zm9vYmFy", "n1_a"]) {
    assert.deepEqual(carriedValues(token, ["n1"]), [], token);
  }
});

const clientRequests = [
  ["8.L2421a", "expand[]"],
  ["8.L2423a", "filter[created_at][gte]"],
] as const;

function storageCase(id: string) {
  const found = FAMILY_CASES.resources?.find((row) => row.requirements.some((record) => record.id === id));
  assert.ok(found, id);
  return found;
}

for (const [id, parameter] of clientRequests) {
  test(`${id}: Not applicable only after the target refuses the client request with HTTP 400 invalid_request`, async () => {
    await behind({}, async (resources) => {
      const result = await runLegacyFamilyCase(storageCase(id), { families: { resources } });
      assert.equal(result.outcome, "not-applicable", JSON.stringify(result));
      if (result.outcome === "not-applicable") {
        const refusal = result.evidence.find(({ source }) => source.includes(parameter));
        assert.ok(refusal, "the refused client request is cited");
        assert.ok(refusal.observation.includes("400"), refusal.observation);
      }
    });
  });

  test(`${id}: a target that serves the client request leaves the condition reachable, so it is Not verified`, async () => {
    await behind(
      {
        forward: (exchange) => {
          const url = new URL(exchange.url);
          for (const name of [...url.searchParams.keys()]) {
            if (name === "expand[]" || name.startsWith("filter[")) {
              url.searchParams.delete(name);
            }
          }
          return { ...exchange, url };
        },
      },
      async (resources) => {
        const result = await runLegacyFamilyCase(storageCase(id), { families: { resources } });
        assert.equal(result.outcome, "not-verified", JSON.stringify(result));
        if (result.outcome === "not-verified") {
          assert.equal(result.cause, "suite");
          assert.ok(result.missingInput.includes("HTTP 400 invalid_request"), result.missingInput);
        }
      }
    );
  });
}

const FIRST_RECEIVED = Date.UTC(2030, 0, 1);
const WALL_TIME = FIRST_RECEIVED + 1000;
const DELETE_BY = FIRST_RECEIVED + 86_400_000;

interface LateCompletionCase {
  readonly expected: "fail" | "not-verified" | "pass";
  readonly movedDeadline?: true;
  /** The completion time in the client's own record; null records none. */
  readonly recorded?: number | null;
  /** The completion time the service relays and records; undefined keeps the time the application reported. */
  readonly relayed?: number;
}

const LATE_COMPLETION_CASES: Record<string, LateCompletionCase> = {
  "a service that clamps a future completion time to its request time": {
    relayed: WALL_TIME,
    expected: "not-verified",
  },
  "a clamp read against a service clock a few seconds ahead of the suite's": {
    relayed: WALL_TIME + 3000,
    expected: "not-verified",
  },
  "a completion reported on time, far from the request time": { relayed: DELETE_BY - 60_000, expected: "fail" },
  "a completion reported on time, a minute after the request time": { relayed: WALL_TIME + 60_000, expected: "fail" },
  "a completion recorded late": { expected: "pass" },
  "a moved deletion deadline": { movedDeadline: true, expected: "fail" },
  "a late relay with no completion in the client's record": { recorded: null, expected: "fail" },
  "a clamped relay with no completion in the client's record": {
    relayed: WALL_TIME,
    recorded: null,
    expected: "fail",
  },
  "a clamped relay with a moved deadline": { relayed: WALL_TIME, movedDeadline: true, expected: "fail" },
};

for (const [name, spec] of Object.entries(LATE_COMPLETION_CASES)) {
  test(`7.18-13b late completion: ${name} is ${spec.expected}`, async (t) => {
    t.mock.timers.enable({ apis: ["Date"], now: WALL_TIME });
    const grantId = "fixture-grant";
    let reported: number | undefined;
    let clock: number | undefined;
    const scenario = lateCompletionScenario((time) => {
      clock = time;
    });
    const relayed = () => spec.relayed ?? reported;
    const recorded = () => (spec.recorded === null ? undefined : (spec.recorded ?? relayed()));
    const fixture = {
      declared: {
        grant: async () => ({
          grantId,
          erasureRecord: () => {
            const completedAt = reported === undefined ? undefined : recorded();
            return Promise.resolve({
              firstReceivedAt: FIRST_RECEIVED,
              deleteBy: spec.movedDeadline && reported !== undefined ? DELETE_BY + 1 : DELETE_BY,
              ...(completedAt === undefined ? {} : { completedAt }),
            });
          },
          reportErasure: (report: { report: string; reportedAt?: string }) => {
            if (report.report === "completed") {
              reported = Date.parse(report.reportedAt ?? "");
            }
            return Promise.resolve({ ok: true, status: 200 });
          },
        }),
      },
      peer: {
        issueRecoveryToken: async () => "fixture-recovery",
        fixture: {
          endGrant: () => undefined,
          lifecycleReports: () => {
            const time = reported === undefined ? undefined : relayed();
            return time === undefined
              ? []
              : [{ grant_id: grantId, report: "completed", reported_at: new Date(time).toISOString() }];
          },
        },
      },
    };
    const result = await scenario(fixture as unknown as Parameters<typeof scenario>[0]);
    assert.equal(clock, undefined, "the peer clock is restored for every outcome");
    assert.equal(legacyOutcomeName(result.outcome), spec.expected, JSON.stringify(result));
    if (isUndecided(result)) {
      assert.equal("reason" in result ? legacyUndecided(result.reason).cause : result.cause, "suite");
    }
  });
}
