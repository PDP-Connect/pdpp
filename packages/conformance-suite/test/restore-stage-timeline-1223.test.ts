// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import { controlCallsOf, withControlCallLog } from "../src/harness/control-calls.ts";
import { recordRestoreCredential, restoreStage } from "../src/harness/restore-timeline.ts";

test("a restore timeline retains ordering, status and adopted generation without copying private inputs", async () => {
  const trace = await withControlCallLog(async () => {
    await restoreStage("snapshot", async () => "private-snapshot-handle");
    await restoreStage("restore", async () => undefined);
    await restoreStage("boot-adoption", async () => undefined);
    recordRestoreCredential("bootstrap-bearer", 3);
    await restoreStage("protected-read", async () => ({ status: 401, body: "private-response", url: "https://private.invalid/?key=fixture" }), (result) => result.status);
    await assert.rejects(restoreStage("owner-proof", async () => { throw new Error("private-error"); }));
    return "case result";
  });
  const rows = controlCallsOf(trace.calls, trace.restoreTimeline).restoreTimeline;
  assert.deepEqual(rows?.map(({ stage }) => stage), ["snapshot", "restore", "boot-adoption", "owner-credential", "protected-read", "owner-proof"]);
  assert.equal(rows?.[3]?.credentialGeneration, 3);
  assert.equal(rows?.[4]?.httpStatus, 401);
  assert.equal(rows?.[5]?.result, "threw");
  assert.doesNotMatch(JSON.stringify(rows), /private-|key=/u);
});

test("an unfinished stage is snapshotted as pending, not completed", async () => {
  const trace = await withControlCallLog(async () => {
    void restoreStage("handoff", async () => await new Promise<never>(() => {}));
  });
  assert.equal(trace.restoreTimeline[0]?.result, "pending");
  assert.equal(trace.restoreTimeline[0]?.httpStatus, undefined);
});
