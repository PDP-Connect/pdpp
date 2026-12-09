// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// AS-32 inventory case: a pairwise client handle (Core 1429) is not a wider scope, and an extra or
// unapproved instance is still a fail.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { AuthorizationPrivacyFixture } from "../src/harness/adapter.ts";
import { makeContext, runCase } from "../src/harness/runner.ts";
import { SelfTestAdapter } from "../src/targets/self-test-adapter.ts";
import { CONSENT_ARTIFACT_CASES } from "../src/tests/consent-artifact.ts";

const CASE_ID = "AS-32/client-result-contains-only-approved-inventory";
const APPROVED = { sourceId: "src", stream: "notes", instanceId: "internal-1" };
const UNAPPROVED = ["other-stream", "other-instance"];

class Fixture extends SelfTestAdapter {
  readonly handles: string[];
  readonly extra: Record<string, unknown>;
  constructor(handles: string[], extra: Record<string, unknown> = {}) {
    super();
    this.handles = handles;
    this.extra = extra;
  }
  authorizationPrivacyFixture = (): Promise<AuthorizationPrivacyFixture | null> =>
    Promise.resolve({
      successful: {
        approved: APPROVED,
        unapproved: UNAPPROVED,
        tokenResponse: {
          ...this.extra,
          authorization_details: [
            {
              type: "https://pdpp.dev/data-access",
              grant: { source: { id: "src" }, streams: [{ name: "notes", instance_ids: this.handles }] },
            },
          ],
        },
      },
    });
}

async function outcome(handles: string[], extra: Record<string, unknown> = {}) {
  const adapter = new Fixture(handles, extra);
  const { streams } = await adapter.setup();
  try {
    const found = CONSENT_ARTIFACT_CASES.find((candidate) => candidate.caseId === CASE_ID);
    assert.ok(found);
    return await runCase(found, makeContext(adapter, streams));
  } finally {
    await adapter.teardown();
  }
}

describe("AS-32 client result inventory", () => {
  it("passes when the handle is the approved identifier", async () => {
    assert.equal((await outcome(["internal-1"])).outcome, "pass");
  });
  it("does not fail one pairwise handle that differs from the owner-review identifier", async () => {
    assert.equal((await outcome(["pairwise-abc"])).outcome, "not-run");
  });
  it("fails a second handle", async () => {
    assert.equal((await outcome(["internal-1", "pairwise-abc"])).outcome, "fail");
  });
  it("fails a leaked unapproved item even when the instance handle is unmapped", async () => {
    assert.equal((await outcome(["pairwise-abc"], { note: "other-stream" })).outcome, "fail");
  });
  it("fails a known unapproved instance", async () => {
    assert.equal((await outcome(["other-instance"])).outcome, "fail");
  });
});
