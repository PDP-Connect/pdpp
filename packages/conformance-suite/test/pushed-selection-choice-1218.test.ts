// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// A shape case asks to read the review its own pushed request opened by passing the streams it pushed as the owner's choice.
// A pushed product offers no narrowing, so that choice must be taken as "no change"; a real narrowing still cannot be taken.
//
// Protected risk: every selection-shape case on a pushed product ending "HTTP 201 did not establish review or refusal".

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { narrowsNothing, pushedOwnerCallback } from "../src/harness/families/flip-auth-pushed-selection.ts";

it("a pushed refusal needs a real listener receipt for the registered path and exact fresh state", () => {
  const uri = "http://127.0.0.1:32461/callback";
  const valid = new URLSearchParams("state=current&error=access_denied");
  const captured = pushedOwnerCallback(valid, uri, uri, "current");
  assert.equal(captured?.redirect?.location, `${uri}?state=current&error=access_denied`);
  assert.equal(pushedOwnerCallback(undefined, uri, uri, "current"), undefined);
  assert.equal(pushedOwnerCallback(valid, uri, uri, "different"), undefined);
  assert.equal(pushedOwnerCallback(valid, uri, `${uri}/other`, "current"), undefined);
  valid.append("state", "current");
  assert.equal(pushedOwnerCallback(valid, uri, uri, "current"), undefined);
});

const details = [{ type: "https://pdpp.dev/data-access", streams: [{ name: "items", fields: ["id", "ghost"] }, { name: "other" }] }];

describe("an owner choice against a pushed request", () => {
  it("is no change when it names the pushed streams with the pushed fields", () => {
    assert.equal(narrowsNothing({ streams: [{ name: "items", fields: ["id", "ghost"] }, { name: "other" }] }, details), true);
  });

  it("is no change for a push that named no streams", () => {
    assert.equal(narrowsNothing({ streams: [] }, [{ type: "x", minimum: {} }]), true);
  });

  it("is a narrowing when a stream, a field or a window differs", () => {
    assert.equal(narrowsNothing({ streams: [{ name: "items", fields: ["id", "ghost"] }] }, details), false);
    assert.equal(narrowsNothing({ streams: [{ name: "items", fields: ["id"] }, { name: "other" }] }, details), false);
    assert.equal(
      narrowsNothing({ streams: [{ name: "items", fields: ["id", "ghost"], timeRange: { since: "2020-01-01" } }, { name: "other" }] }, details),
      false
    );
    assert.equal(narrowsNothing({ streams: [{ name: "items" }, { name: "third" }] }, details), false);
  });

  it("is no change when the window it states is the one the request already states", () => {
    const window = { since: "2020-01-01T00:00:00Z", until: "2020-02-01T00:00:00Z" };
    const asked = [{ type: "https://pdpp.dev/data-access", streams: [{ name: "items", time_range: window }] }];
    assert.equal(narrowsNothing({ streams: [{ name: "items", timeRange: { ...window } }] }, asked), true);
    assert.equal(narrowsNothing({ streams: [{ name: "items", timeRange: { since: window.since } }] }, asked), false);
    assert.equal(narrowsNothing({ streams: [{ name: "items", timeRange: { ...window, until: "2020-01-15T00:00:00Z" } }] }, asked), false);
  });

  it("is a change when the owner proposes a retention, even with the pushed streams unchanged", () => {
    const same = [{ name: "items", fields: ["id", "ghost"] }, { name: "other" }];
    assert.equal(narrowsNothing({ streams: same, proposedRetention: { max_duration: "P7D", on_expiry: "delete" } }, details), false);
  });
});
