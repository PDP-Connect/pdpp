// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import test from "node:test";
import type { ControlRequestsV1 } from "../src/controls/v1.ts";
import { missingControlMessageV1, missingControlsV1, missingInputsV1 } from "../src/controls/v1.ts";

const pending = "fixture-request";
const owner = "fixture-owner";
const GRANTOR_AUTHORITY_LINE = /Not run: owner-review is missing input grantorAuthority\. Supply grantorAuthority/u;

test("representative approval needs its grantor set, the grantors' authority and whether they approve jointly", () => {
  const complete = {
    action: "approve",
    pending,
    owner,
    grantors: [{ owner: "fixture-grantor", capacity: "guardian" }],
    grantorAuthority: "policy-evidence",
    jointGrantors: true,
  };
  assert.deepEqual(missingInputsV1("owner-review", complete), []);
  assert.deepEqual(
    missingInputsV1("owner-review", { action: "approve", pending, owner }),
    [],
    "a plain approval declares no grantors"
  );
  assert.deepEqual(missingInputsV1("owner-review", { ...complete, grantorAuthority: undefined }), ["grantorAuthority"]);
  assert.deepEqual(missingInputsV1("owner-review", { ...complete, jointGrantors: undefined }), ["jointGrantors"]);
  assert.deepEqual(
    missingInputsV1("owner-review", { ...complete, jointGrantors: false }),
    [],
    "a deployment that does not require joint approval says so"
  );
  assert.deepEqual(missingInputsV1("owner-review", { ...complete, grantors: [{ owner: "fixture-grantor" }] }), [
    "grantors.capacity",
  ]);
  assert.deepEqual(missingInputsV1("owner-review", { ...complete, grantors: [] }), ["grantors"]);
  assert.deepEqual(
    missingInputsV1("owner-review", { action: "approve", pending, owner, grantorAuthority: "policy-evidence" }),
    ["grantors", "jointGrantors"]
  );
});

test("a grantor identity names the capacity it approves in and the evidence of its authority", () => {
  assert.deepEqual(missingInputsV1("identities", { action: "arrange", owner }), []);
  assert.deepEqual(
    missingInputsV1("identities", {
      action: "arrange",
      owner,
      relationship: "grantor",
      capacity: "parent",
      grantorAuthority: "register-ref",
    }),
    []
  );
  assert.deepEqual(missingInputsV1("identities", { action: "arrange", owner, relationship: "grantor" }), [
    "capacity",
    "grantorAuthority",
  ]);
  assert.deepEqual(
    missingInputsV1("identities", { action: "arrange", owner, relationship: "grantor", capacity: "parent" }),
    ["grantorAuthority"]
  );
});

test("an owner language preference is checked against the request's ui_locales in both directions", () => {
  assert.deepEqual(
    missingInputsV1("owner-review", { action: "show", pending, owner }),
    [],
    "a plain view declares no language"
  );
  assert.deepEqual(
    missingInputsV1("owner-review", { action: "show", pending, owner, language: "fr", uiLocales: ["es-MX"] }),
    []
  );
  assert.deepEqual(missingInputsV1("owner-review", { action: "show", pending, owner, uiLocales: ["es-MX"] }), [
    "language",
  ]);
  assert.deepEqual(missingInputsV1("owner-review", { action: "show", pending, owner, language: "fr" }), ["uiLocales"]);
  assert.deepEqual(
    missingInputsV1("owner-review", { action: "show", pending, owner, language: "fr", uiLocales: [] }),
    [],
    "an empty request language list is a complete answer"
  );
});

test("a security revocation names its reason, and the disposition is offered later rather than required", () => {
  assert.deepEqual(missingInputsV1("lifecycle", { action: "end", subject: "grant-1", disposition: "keep" }), []);
  assert.deepEqual(
    missingInputsV1("lifecycle", { action: "end", subject: "grant-1" }),
    ["disposition"],
    "an owner ending needs an explicit disposition"
  );
  assert.deepEqual(missingInputsV1("lifecycle", { action: "end", subject: "grant-1", cause: "security" }), ["reason"]);
  assert.deepEqual(
    missingInputsV1("lifecycle", { action: "end", subject: "grant-1", cause: "security", reason: "client delisted" }),
    []
  );
});

test("whole-client and server scopes name the complete set of grants they cover", () => {
  assert.deepEqual(
    missingInputsV1("lifecycle", {
      action: "withdraw",
      subject: "client-1",
      disposition: "delete",
      scope: "whole-client",
    }),
    ["affected"]
  );
  assert.deepEqual(
    missingInputsV1("lifecycle", {
      action: "withdraw",
      subject: "client-1",
      disposition: "delete",
      scope: "whole-client",
      affected: ["grant-1", "grant-2"],
    }),
    []
  );
  assert.deepEqual(
    missingInputsV1("lifecycle", { action: "end", subject: "as-1", disposition: "keep", scope: "server" }),
    ["affected"]
  );
  assert.deepEqual(
    missingInputsV1("lifecycle", { action: "end", subject: "as-1", disposition: "keep", scope: "grant" }),
    []
  );
});

test("an advance erasure election names whether it takes effect at the end of the grant", () => {
  assert.deepEqual(missingInputsV1("lifecycle", { action: "record-erasure", subject: "grant-1" }), ["election"]);
  assert.deepEqual(
    missingInputsV1("lifecycle", { action: "record-erasure", subject: "grant-1", election: "advance" }),
    []
  );
});

test("a restore names the terminal event the restored state may lack", () => {
  assert.deepEqual(missingInputsV1("restart", { action: "restart", deployment: "d" }), []);
  assert.deepEqual(missingInputsV1("restart", { action: "restart", deployment: "d", restoreFrom: "backup" }), [
    "terminalEvent",
  ]);
  assert.deepEqual(missingInputsV1("restart", { action: "restart", deployment: "d", terminalEvent: "erasure-1" }), [
    "restoreFrom",
  ]);
  assert.deepEqual(
    missingInputsV1("restart", {
      action: "restart",
      deployment: "d",
      restoreFrom: "stale-replica",
      terminalEvent: "erasure-1",
    }),
    []
  );
});

test("a collection event names when it completed, so freshness can be checked", () => {
  const record = { kind: "record", id: "r1", content: { x: 1 } };
  assert.deepEqual(missingInputsV1("seed", { action: "create", source: "s", item: record }), []);
  assert.deepEqual(missingInputsV1("seed", { action: "create", source: "s", item: record, collection: "success" }), [
    "completedAt",
  ]);
  assert.deepEqual(
    missingInputsV1("seed", { action: "create", source: "s", item: record, completedAt: "2026-12-09T10:00:00Z" }),
    ["collection"]
  );
  assert.deepEqual(
    missingInputsV1("seed", {
      action: "create",
      source: "s",
      item: record,
      collection: "failure",
      completedAt: "2026-12-09T10:00:00Z",
    }),
    []
  );
});

test("a declaration host names its redirect targets and the destination its connection is checked against", () => {
  const issuer = { kind: "issuer", address: "https://issuer.example" };
  assert.deepEqual(missingInputsV1("peers", { action: "bind", peer: issuer }), []);
  const host = { kind: "declaration-host", address: "https://declarations.example/source.json" };
  assert.deepEqual(missingInputsV1("peers", { action: "bind", peer: host }), [
    "peer.redirects",
    "peer.destinationAddress",
  ]);
  assert.deepEqual(missingInputsV1("peers", { action: "bind", peer: { ...host, destinationAddress: "203.0.113.7" } }), [
    "peer.redirects",
  ]);
  assert.deepEqual(
    missingInputsV1("peers", { action: "bind", peer: { ...host, redirects: [], destinationAddress: "203.0.113.7" } }),
    [],
    "a host that redirects nowhere says so with an empty list"
  );
});

test("storage authority is not a peer kind, because Core states no duty for it", () => {
  const kind: ControlRequestsV1["peers"]["peer"]["kind"] = "declaration-host";
  assert.equal(kind, "declaration-host");
  // @ts-expect-error storage-authority was removed from the peer kinds; the typecheck fails if it returns.
  const removed: ControlRequestsV1["peers"]["peer"]["kind"] = "storage-authority";
  assert.equal(removed, "storage-authority");
});

test("each client scenario names the input it needs: downstream holders, restore replay and clock rollback", () => {
  assert.deepEqual(
    missingInputsV1("app-driver", { action: "sync", application: "app", scenario: { kind: "plain" } }),
    []
  );
  assert.deepEqual(
    missingInputsV1("app-driver", {
      action: "redeliver",
      application: "app",
      scenario: { kind: "downstream-holders" },
    }),
    ["downstreamHolders"]
  );
  assert.deepEqual(
    missingInputsV1("app-driver", {
      action: "redeliver",
      application: "app",
      scenario: { kind: "downstream-holders" },
      downstreamHolders: [],
    }),
    ["downstreamHolders"],
    "a relay with no holder is not a relay"
  );
  assert.deepEqual(
    missingInputsV1("app-driver", {
      action: "redeliver",
      application: "app",
      scenario: { kind: "downstream-holders" },
      downstreamHolders: ["party-1"],
    }),
    []
  );
  assert.deepEqual(
    missingInputsV1("app-driver", { action: "sync", application: "app", scenario: { kind: "restore-replay" } }),
    ["restoredBackup"]
  );
  assert.deepEqual(
    missingInputsV1("app-driver", {
      action: "sync",
      application: "app",
      scenario: { kind: "restore-replay" },
      restoredBackup: "backup-1",
    }),
    []
  );
  assert.deepEqual(
    missingInputsV1("app-driver", { action: "sync", application: "app", scenario: { kind: "clock-rollback" } }),
    ["clockRollbackSeconds"]
  );
  assert.deepEqual(
    missingInputsV1("app-driver", {
      action: "sync",
      application: "app",
      scenario: { kind: "clock-rollback" },
      clockRollbackSeconds: 0,
    }),
    []
  );
});

test("an absolute clock target satisfies the advance action in place of seconds", () => {
  assert.deepEqual(missingInputsV1("clock", { action: "advance" }), ["seconds"]);
  assert.deepEqual(missingInputsV1("clock", { action: "advance", seconds: 0 }), []);
  assert.deepEqual(missingInputsV1("clock", { action: "advance", untilMs: 1_800_000_000_000 }), []);
});

test("a Not run line names each missing new input, and a complete binding leaves none", () => {
  const drafts = {
    "owner-review": { action: "approve", pending, owner, grantors: [{ owner: "g", capacity: "guardian" }] },
    lifecycle: { action: "record-erasure", subject: "grant-1" },
  } as const;
  const missing = missingControlsV1({}, drafts as never, "server").filter((item) => item.kind === "input");
  assert.deepEqual(
    missing.map((item) => (item.kind === "input" ? `${item.operation}:${item.input}` : "")),
    ["owner-review:grantorAuthority", "owner-review:jointGrantors", "lifecycle:election"]
  );
  assert.match(missingControlMessageV1(missing), GRANTOR_AUTHORITY_LINE);
});
