// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Query-surface sweep: a positive control passes only on the decoded, expected body, and an
// observed failure is never replaced by a Not verified verdict for a later missing input.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { TargetAdapter } from "../src/harness/adapter.ts";
import { outcomeForRecord } from "./fixtures/legacy-record-outcomes.ts";
import type { Handler, Reply } from "./fixtures/query-surface-loopback.ts";
import { drive, EXPIRED, stream, TERMINAL } from "./fixtures/query-surface-loopback.ts";

describe("RS-7 expired cursor: the live control is a decoded resume page", () => {
  const caseId = "RS-7/expired-sync-cursor-reported-as-gone";
  const hooks = (expired: { value: boolean }): Partial<TargetAdapter> => ({
    writeRecordField: () => Promise.resolve(true),
    expireSyncCursor: () => {
      expired.value = true;
      return Promise.resolve(true);
    },
  });
  const server =
    (
      expired: { value: boolean },
      live: Reply,
      opening: Reply = { status: 200, body: TERMINAL },
      refusal: Reply = { status: 410, body: EXPIRED }
    ): Handler =>
    (url) => {
      if (url.searchParams.get("changes_since") === "tok") {
        return expired.value ? refusal : live;
      }
      return opening;
    };
  const run = (live: Reply, opening?: Reply) => {
    const expired = { value: false };
    return drive(caseId, server(expired, live, opening), { adapter: hooks(expired) });
  };

  it("passes when the live control is a list page and the expired cursor is a 410", async () => {
    const result = await run({
      status: 200,
      body: { object: "list", data: [], has_more: false, next_changes_since: "t2" },
    });
    assert.equal(result.outcome, "pass");
  });
  it("decides the expired-token record only from the expired leg", async () => {
    const live = { status: 200, body: TERMINAL };
    assert.equal(outcomeForRecord(await run(live), "8.L2226c")?.outcome, "pass");
    assert.equal(outcomeForRecord(await run({ status: 200, body: {} }), "8.L2226c")?.outcome, "not-verified");

    const expired = { value: false };
    const wrongCode = { status: 410, body: { error: { code: "invalid_cursor" } } };
    const faulty = await drive(caseId, server(expired, live, undefined, wrongCode), { adapter: hooks(expired) });
    assert.equal(outcomeForRecord(faulty, "8.L2226c")?.outcome, "fail");
    assert.equal(
      faulty.evidence?.slice(0, 2).every(({ response }) => response.status === 200),
      true
    );
  });

  it("is judged on a target that declares a record fixture even when no seeded stream is mutable-state, and is not a capability skip", async () => {
    const appendOnly = [stream({ semantics: "append_only" })];
    const live = () => ({ status: 200, body: TERMINAL });
    const noFixture = await drive(caseId, live, { streams: appendOnly });
    assert.match(JSON.stringify(noFixture.reason ?? noFixture), /capability/u, "without a fixture the case stays conditional on the capability");
    const fixture = await drive(caseId, live, { streams: appendOnly, adapter: { recordOperatorFixture: () => Promise.resolve(null) } });
    assert.doesNotMatch(JSON.stringify(fixture.reason ?? fixture), /capability/u);
    assert.match(JSON.stringify(fixture.reason ?? fixture), /seed/u, "it reaches the lost-history path, which asks for the empty instance");
  });

  it("fails when the live control is a 200 with a malformed body, though the expired cursor is a 410", async () => {
    assert.equal((await run({ status: 200, body: {} })).outcome, "fail");
  });
  it("fails when the live control is a 200 that is not JSON-object shaped at all", async () => {
    assert.equal((await run({ status: 200, body: "ok" })).outcome, "fail");
  });
  it("fails when a freshly issued cursor is refused", async () => {
    assert.equal((await run({ status: 500, body: { error: { code: "server_error" } } })).outcome, "fail");
  });
  it("fails when the opening session read is refused, not Not verified", async () => {
    assert.equal((await run({ status: 200, body: TERMINAL }, { status: 500, body: {} })).outcome, "fail");
  });
});
