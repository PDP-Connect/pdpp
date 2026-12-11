// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
import assert from "node:assert/strict";
import { test } from "node:test";
import type { AssertionOutcome } from "../src/report/result.ts";
import { continuousRenewalWitness, issuedIntrospectionGrantMatches } from "../src/tests/token-family.ts";

const pass: AssertionOutcome = { outcome: "pass", evidence: [{ source: "fixture", observation: "observed" }] };

test("a finite initial token is not proof of its renewed successor", () => {
  assert.equal(continuousRenewalWitness(pass, pass, undefined).outcome, "not-run");
  assert.equal(continuousRenewalWitness(pass, pass, pass).outcome, "pass");
});

test("an introspection detail has to match the independently issued grant", () => {
  const grant = { grant_id: "fixture", streams: [{ name: "records", fields: ["id"] }] };
  const detail = { type: "https://pdpp.dev/data-access", grant };
  assert.equal(issuedIntrospectionGrantMatches({}, [detail]), undefined);
  assert.equal(issuedIntrospectionGrantMatches(grant, [detail]), true);
  assert.equal(issuedIntrospectionGrantMatches(grant, [detail, detail]), false);
  assert.equal(issuedIntrospectionGrantMatches(grant, [{ ...detail, grant: { ...grant, streams: [] } }]), false);
});
