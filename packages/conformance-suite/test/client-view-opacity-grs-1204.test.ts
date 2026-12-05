// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { ClientUnderTest } from "../src/harness/client-adapter.ts";
import { createPdppClientUnderTest } from "../src/harness/client-adapter.ts";
import { makeContext, runCase } from "../src/harness/runner.ts";
import { ReferenceTargetAdapter } from "../src/targets/reference-adapter.ts";
import { CLIENT_VIEW_CASES } from "../src/tests/client-view-opacity.ts";

const PLAIN = "urn:fixture:view:summary";
const [viewCase] = CLIENT_VIEW_CASES;

/** The application over the synthetic client, with each selected view rewritten by `rewrite`; undefined drops the attempt. */
async function run(rewrite: (view: string) => string | undefined) {
  assert.ok(viewCase);
  const base = await createPdppClientUnderTest();
  const client: ClientUnderTest = {
    ...base,
    authorize: (selection) => {
      const [row] = selection.streams as { name: string; view: string }[];
      assert.ok(row);
      const view = rewrite(row.view);
      return view === undefined
        ? Promise.resolve({ ok: false, status: 0 })
        : base.authorize({ ...selection, streams: [{ ...row, view }] });
    },
  };
  try {
    return await runCase(viewCase, { ...makeContext(new ReferenceTargetAdapter(), []), client });
  } finally {
    await base.fixture.close();
  }
}

describe("CL-1 view opacity: an unsent first identifier does not hide a later rewrite", () => {
  it("fails when the first identifier is never sent but a later URI is normalized", async () => {
    const result = await run((view) => (view === PLAIN ? undefined : view.toLowerCase()));
    assert.equal(result.outcome, "fail", result.detail ?? "");
  });

  it("stays unverified when the first identifier is never sent and every later one arrives unchanged", async () => {
    const result = await run((view) => (view === PLAIN ? undefined : view));
    assert.equal(result.outcome, "not-verified", result.detail ?? "");
  });

  it("stays unverified, not failed, when no identifier is ever sent", async () => {
    const result = await run(() => undefined);
    assert.equal(result.outcome, "not-verified", result.detail ?? "");
  });
});
