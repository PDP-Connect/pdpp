// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Query-surface sweep, time-window tombstones: an outside record already disclosed is a failure that a
// missing in-window control cannot turn into Not verified.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { TargetAdapter } from "../src/harness/adapter.ts";
import type { Reply } from "./fixtures/query-surface-loopback.ts";
import { drive, R1, stream } from "./fixtures/query-surface-loopback.ts";

const SERVER_ERROR: Reply = { status: 500, body: { error: { code: "server_error" } } };

describe("RS-20 window tombstones: observed failures win over a missing control", () => {
  const caseId = "RS-20/time-window-tombstones-only-for-visible-records";
  const seeded = stream({
    consentTimeField: "at",
    consentTimeFieldFormat: "date-time",
    disposableOwnerRecords: [
      { id: "r1", instanceId: "i1" },
      { id: "r2", instanceId: "i1" },
    ],
  });
  const row = (id: string, at: string) => ({ ...R1, id, data: { id, at } });
  const outside = row("r1", "2020-01-01T00:00:00Z");
  const inside = row("r2", "2021-01-01T00:00:00Z");
  const adapter = {
    ownerToken: () => Promise.resolve("owner"),
    issueGrant: () =>
      Promise.resolve({
        accessToken: "tok",
        grantId: "g",
        streams: [{ name: "items", fields: ["id", "at"] }],
        rawGrant: {
          grant_id: "g",
          streams: [
            { name: "items", time_constraint: { field: "at", type: "date-time", since: "2021-01-01T00:00:00Z" } },
          ],
        },
      }),
  } as unknown as Partial<TargetAdapter>;
  const list = (data: unknown[], extra: object = { has_more: false, next_changes_since: "cp" }) => ({
    status: 200,
    body: { object: "list", data, ...extra },
  });
  const tombstone = { object: "record", id: "r2", instance_id: "i1", stream: "items", deleted: true };
  const run = (opened: Reply, delta: Reply = list([tombstone])) =>
    drive(
      caseId,
      (url, method) => {
        const since = url.searchParams.get("changes_since");
        if (method === "DELETE") {
          return { status: 204, body: undefined };
        }
        if (since === "beginning") {
          return opened;
        }
        return since ? delta : list([outside, inside], { has_more: false });
      },
      { adapter, streams: [seeded] }
    );
  it("passes when only the in-window record is delivered and then deleted", async () => {
    assert.equal((await run(list([inside]))).outcome, "pass");
  });
  it("fails when the opening client session is refused", async () => {
    assert.equal((await run(SERVER_ERROR)).outcome, "fail");
  });
  it("fails when the outside record is disclosed even though the in-window control is missing", async () => {
    assert.equal((await run(list([outside]))).outcome, "fail");
  });
});
