// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import type { PdppResponse } from "../src/harness/http.ts";
import type { LifecycleFixture } from "../src/harness/lifecycle-deployment.ts";
import { inconclusive } from "../src/harness/runner.ts";
import { DAY } from "../src/tests/held-data.ts";
import type { LifecycleClient } from "../src/tests/lifecycle-case.ts";
import { validateRetainedUntil } from "../src/tests/lifecycle-retention-reports.ts";

test("a transient response cannot decide any C9 retention-validation leg", async () => {
  const grant = { grantId: "fixture-grant", clientId: "fixture-client" };
  const recovery = { access_token: "fixture-recovery" };
  const fixture = {
    issue: async () => grant,
    ownerErase: async () => ({ acknowledged: true }),
    recover: async () => ({ status: 200, body: recovery, json: recovery }),
  } as unknown as LifecycleFixture;
  const now = Date.UTC(2030, 0, 1);
  const at = new Date(now).toISOString();
  const wire = {
    grants: [{
      grant_id: grant.grantId, read_state: "revoked", held_data: "erase", assessed_at: at, ended_at: at,
      erasure: {
        instruction_id: "fixture-instruction", accepted_at: at, effective_at: at,
        stop_use_by: new Date(now + 2 * DAY).toISOString(),
      },
    }],
  };
  const response = (status: number, json: unknown): PdppResponse => ({ status, json } as PdppResponse);
  for (const [atLeg, expected] of [
    [0, "The invalid retention report did not receive a settled response."],
    [3, "The future-dated retention report did not receive a settled response."],
    [4, "The valid retention report did not receive a settled response."],
  ] as const) {
    let report = 0;
    const query: LifecycleClient = async (_grant, fields) => {
      if (!fields) return response(200, wire);
      return report++ === atLeg ? response(503, {}) : response(400, { error: "invalid_request" });
    };
    assert.deepEqual(await validateRetainedUntil(fixture, query), inconclusive(expected));
    assert.equal(report, atLeg + 1);
  }
});
