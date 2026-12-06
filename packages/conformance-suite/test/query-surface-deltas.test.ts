// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Query-surface sweep, projection deltas: a resume of a valid checkpoint that is refused or undecodable
// is a failure the case reports, not a Not verified verdict.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { SeededStream, TargetAdapter } from "../src/harness/adapter.ts";
import type { Reply } from "./fixtures/query-surface-loopback.ts";
import { drive, R1, stream, TERMINAL } from "./fixtures/query-surface-loopback.ts";

const SERVER_ERROR: Reply = { status: 500, body: { error: { code: "server_error" } } };

describe("RS-7 projection eligibility: a refused or undecodable delta is a failure", () => {
  const caseId = "RS-7/sync-eligibility-computed-on-the-authorized-projection";
  const seeded = stream({
    fields: ["id", "visible", "hidden"],
    expectedOwnerMetadata: { schemaFieldTypes: { id: "string", visible: "string", hidden: "string" } },
  } as Partial<SeededStream>);
  const empty = { object: "list", data: [], has_more: false, next_changes_since: "t2" };
  // `deltas` answers each resume of the opening token in order: first after the hidden write, then after the visible one.
  const run = (deltas: (visibleValue: string | undefined) => readonly Reply[]) => {
    let visibleValue: string | undefined;
    let resumes = 0;
    const adapter = {
      writeRecordField: (_stream: string, _id: string, field: string, value: unknown) => {
        if (field === "visible") {
          visibleValue = String(value);
        }
        return Promise.resolve(true);
      },
      issueGrant: () =>
        Promise.resolve({
          accessToken: "tok",
          grantId: "g",
          streams: [{ name: "items", fields: ["id", "visible"] }],
          rawGrant: { grant_id: "g", streams: [{ name: "items", fields: ["id", "visible"] }] },
        }),
    } as unknown as Partial<TargetAdapter>;
    return drive(
      caseId,
      (url) => {
        if (url.searchParams.get("changes_since") === "beginning") {
          return { status: 200, body: TERMINAL };
        }
        const reply = deltas(visibleValue)[resumes] ?? SERVER_ERROR;
        resumes += 1;
        return reply;
      },
      { adapter, streams: [seeded] }
    );
  };
  const visibleDelta = (value: string | undefined): Reply => ({
    status: 200,
    body: { ...empty, data: [{ ...R1, data: { id: "r1", visible: value } }] },
  });
  it("passes when the hidden write is silent and the visible write surfaces the record", async () => {
    const result = await run((value) => [{ status: 200, body: empty }, visibleDelta(value)]);
    assert.equal(result.outcome, "pass");
  });
  it("fails when the delta after the hidden write is refused", async () => {
    assert.equal((await run(() => [SERVER_ERROR])).outcome, "fail");
  });
  it("fails when the delta after the hidden write is a 200 that is not a list", async () => {
    assert.equal((await run(() => [{ status: 200, body: {} }])).outcome, "fail");
  });
  it("fails when the delta after the visible write is refused", async () => {
    assert.equal((await run(() => [{ status: 200, body: empty }, SERVER_ERROR])).outcome, "fail");
  });
  it("fails when the delta after the visible write is a 200 that is not a list", async () => {
    assert.equal(
      (
        await run(() => [
          { status: 200, body: empty },
          { status: 200, body: {} },
        ])
      ).outcome,
      "fail"
    );
  });
});
