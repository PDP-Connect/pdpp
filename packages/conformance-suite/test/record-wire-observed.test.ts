// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Record-wire cases against a resource server whose every reply is scripted. A failure the case
// already observed must win over a missing input, and a positive control must be the decoded, expected
// reply, not any 200 or 302.

import assert from "node:assert/strict";
import { it } from "node:test";
import type { SeededStream, TargetAdapter } from "../src/harness/adapter.ts";
import { RECORD_WIRE_CASES } from "../src/tests/record-wire.ts";
import { jsonReply, runAgainstScript } from "./fixtures/scripted-target.ts";

const scenario = (caseId: string) => {
  const found = RECORD_WIRE_CASES.find((entry) => entry.caseId === caseId);
  assert.ok(found, caseId);
  return found;
};
const EMISSION = "4.6-10/emission-time-stays-in-owner-envelope";
const STREAM: SeededStream = {
  name: "s",
  fields: ["a"],
  primaryKey: ["id"],
  recordCount: 1,
  semantics: "append_only",
};
const EMITTED = "2026-01-01T00:00:00.000Z";

const emissionTarget = (): Partial<TargetAdapter> => ({
  capabilities: { selfExport: true } as TargetAdapter["capabilities"],
  ownerToken: () => Promise.resolve("owner"),
  issueGrant: () => Promise.resolve({ accessToken: "client", grantId: "g", streams: [] }),
});

for (const [label, ownerRow] of [
  ["the owner page names a different record", { id: "other", instance_id: "o1", emitted_at: EMITTED }],
  ["the owner row has no instance handle", { id: "r1", emitted_at: EMITTED }],
] as const) {
  it(`emitted_at on every client row fails even when ${label}`, async () => {
    const result = await runAgainstScript(
      scenario(EMISSION),
      (request) => {
        if (request.path !== "/v1/streams/s/records") {
          return null;
        }
        return request.token === "owner"
          ? jsonReply({ data: [ownerRow], has_more: false })
          : jsonReply({ data: [{ id: "r1", instance_id: "c1", emitted_at: EMITTED, data: {} }], has_more: false });
      },
      emissionTarget,
      [STREAM]
    );
    assert.equal(result.outcome, "fail", result.detail ?? "");
  });
}
