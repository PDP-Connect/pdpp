// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The query names an owner read scope may not use are one list, applied the same at intake and before anything is sent.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { CORE_QUERY_MEMBERS, ownerReadScopeOf, validateKit } from "../src/harness/kit/kit-config.ts";
import { reviewContract3 } from "../src/run/intake-3.ts";
import { runFor } from "./fixtures/kit-stand-in.ts";

type Json = Record<string, unknown>;
const read = (path: string) => JSON.parse(readFileSync(new URL(path, import.meta.url), "utf8")) as Json;
const declaration = read("../examples/adapter-3/server/declaration.json");
const parameters = read("../examples/adapter-3/server/parameters.json");
const world = { suitePin: "0".repeat(40), isKitFile: () => true, statementList: new Set<string>(), probesWritten: new Set<string>(), resultSummaryError: () => undefined } as never;
const intakeRefuses = (name: string) =>
  reviewContract3(declaration, { ...parameters, ownerReadScope: { [name]: "{source}" } }, world).refusals.some((refusal) => refusal.includes(`ownerReadScope name ${name}`));
const kitRefuses = (name: string) => {
  const run = runFor("http://127.0.0.1:1");
  try {
    validateKit({ ...run, parameters: { ...run.parameters, ownerReadScope: { [name]: "{source}" } } });
    return false;
  } catch {
    return true;
  }
};

describe("the names an owner read scope may not use", () => {
  it("are refused at intake and by the kit check alike, every one of them", () => {
    for (const name of CORE_QUERY_MEMBERS) {
      assert.ok(intakeRefuses(name), `intake accepted ${name}`);
      assert.ok(kitRefuses(name), `the kit check accepted ${name}`);
    }
  });

  it("include the names only one of the two checks knew before (broken twin)", () => {
    for (const name of ["view", "sort", "instance_id", "since", "until", "source"]) assert.ok(CORE_QUERY_MEMBERS.has(name), name);
  });

  it("leave a product's own scope name alone (no reserved name)", () => {
    assert.equal(intakeRefuses("tenant"), false);
    assert.equal(kitRefuses("tenant"), false);
  });
});

describe("the owner read scope of one connection", () => {
  it("names the connection only on a read of that connection", () => {
    const base = runFor("http://127.0.0.1:1");
    const run = { ...base, parameters: { ...base.parameters, ownerReadScope: { origin: "{sourceAlias}", account: "{instance}" } } };
    assert.doesNotThrow(() => validateKit(run));
    assert.deepEqual(ownerReadScopeOf(run, "https://source.invalid", "alias"), { origin: "alias" });
    assert.deepEqual(ownerReadScopeOf(run, "https://source.invalid", "alias", "c-1"), { origin: "alias", account: "c-1" });
  });
});

describe("the sources a kit may name a connection alias for", () => {
  const refusesAlias = (source: string) =>
    reviewContract3(declaration, { ...parameters, connectionAliases: { [source]: "alias" } }, world).refusals.some((refusal) => refusal.includes(`connectionAliases key ${source}`));
  it("include every source the suite writes a connection for, the selection fixture's among them", () => {
    for (const source of ["https://fixture.invalid/source", "https://fixture.invalid/owner-alternate-source", "https://pdpp-conformance.invalid/source/selection"]) {
      assert.equal(refusesAlias(source), false, source);
    }
  });
  it("exclude a source the suite never writes", () => {
    assert.equal(refusesAlias("https://example.invalid/not-a-suite-source"), true);
  });
});
