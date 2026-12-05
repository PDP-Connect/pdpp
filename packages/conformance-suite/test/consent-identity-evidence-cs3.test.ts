// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

/** biome-ignore-all lint/suspicious/useAwait: The fixtures implement async adapter contracts. */

import assert from "node:assert/strict";
import { test } from "node:test";
import type { TargetAdapter } from "../src/harness/adapter.ts";
import { makeContext, runCase } from "../src/harness/runner.ts";
import type {
  DeclarationFetchAttempt,
  DeclarationFetchScenario,
  DeclarationFetchTrace,
  SelectionFixture,
} from "../src/harness/selection-fixture.ts";
import { ReferenceTargetAdapter } from "../src/targets/reference-adapter.ts";
import { CONSENT_IDENTITY_CASES } from "../src/tests/consent-identity-evidence.ts";

const RETRIEVAL = "AS-48/retrieval-audit-shows-https-no-credentials-validated-hops-and-no-remote-schema";
const ADDRESS = "AS-48/each-connection-uses-an-address-from-its-own-fresh-policy-decision";

const bare: SelectionFixture = { clientId: "synthetic-client", instanceId: "synthetic-instance", submit: async () => null };

async function outcome(caseId: string, selection: Partial<SelectionFixture>) {
  const testCase = CONSENT_IDENTITY_CASES.find((candidate) => candidate.caseId === caseId);
  assert.ok(testCase, caseId);
  const adapter: TargetAdapter = new ReferenceTargetAdapter();
  adapter.selectionFixture = async () => ({ ...bare, ...selection });
  return (await runCase(testCase, makeContext(adapter, []))).outcome;
}

function attempt(hop: number, extra: Partial<DeclarationFetchAttempt> = {}): DeclarationFetchAttempt {
  return {
    hop,
    url: `https://declarations.invalid/${hop}`,
    credentialHeaders: [],
    remoteSchemaRetrieved: false,
    validation: { at: hop * 10 + 1, resolved: ["203.0.113.5"], allowed: ["203.0.113.5"] },
    connection: { at: hop * 10 + 2, address: "203.0.113.5" },
    ...extra,
  };
}

/** The redirect hop a network policy refused: validated, never connected. */
function unconnectedHop(): DeclarationFetchAttempt {
  const { connection: _opened, ...hop } = attempt(1, { validation: { at: 11, resolved: ["10.0.0.7"], allowed: [] } });
  return hop;
}

/** The conforming audit of the three scenarios, with `change` applied per scenario. */
function audit(
  change: Partial<Record<DeclarationFetchScenario, DeclarationFetchTrace | null>> = {}
): NonNullable<SelectionFixture["declarationFetch"]> {
  const refused = unconnectedHop();
  const clean: Record<DeclarationFetchScenario, DeclarationFetchTrace | null> = {
    "accepted-pointer": { attempts: [attempt(0)], outcome: "accepted" },
    "redirect-outside-policy": { attempts: [attempt(0), refused], outcome: "rejected" },
    "remote-schema-reference": { attempts: [attempt(0)], outcome: "rejected" },
  };
  return async (scenario) => (scenario in change ? (change[scenario] ?? null) : clean[scenario]);
}

test("the conforming audit passes the retrieval and address cases", async () => {
  assert.equal(await outcome(RETRIEVAL, { declarationFetch: audit() }), "pass");
  assert.equal(await outcome(ADDRESS, { declarationFetch: audit() }), "pass");
});

// P1-8 (AS-48): an offence the audit already shows is judged before a missing trace or control is required.
test("AS-48 retrieval: an http hop fails even when another scenario's trace was not captured", async () => {
  const declarationFetch = audit({
    "accepted-pointer": { attempts: [attempt(0, { url: "http://declarations.invalid/0" })], outcome: "accepted" },
    "redirect-outside-policy": null,
  });
  assert.equal(await outcome(RETRIEVAL, { declarationFetch }), "fail");
});

test("AS-48 retrieval: credential headers fail even when the control pointer was refused", async () => {
  const declarationFetch = audit({
    "accepted-pointer": { attempts: [], outcome: "rejected" },
    "remote-schema-reference": { attempts: [attempt(0, { credentialHeaders: ["Authorization"] })], outcome: "rejected" },
  });
  assert.equal(await outcome(RETRIEVAL, { declarationFetch }), "fail");
});

test("AS-48 retrieval: a remote schema fetch fails even when the outside-policy scenario recorded no redirect hop", async () => {
  const declarationFetch = audit({
    "redirect-outside-policy": { attempts: [attempt(0)], outcome: "rejected" },
    "remote-schema-reference": { attempts: [attempt(0, { remoteSchemaRetrieved: true })], outcome: "rejected" },
  });
  assert.equal(await outcome(RETRIEVAL, { declarationFetch }), "fail");
});

test("AS-48 address: a connection made before its policy decision fails even when another trace was not captured", async () => {
  const declarationFetch = audit({
    "accepted-pointer": { attempts: [attempt(0, { connection: { at: 0, address: "203.0.113.5" } })], outcome: "accepted" },
    "remote-schema-reference": null,
  });
  assert.equal(await outcome(ADDRESS, { declarationFetch }), "fail");
});

// P1-9 (AS-48): a pass needs a connected, validated HTTPS retrieval in the accepted control.
test("AS-48 retrieval: an empty audit is not a pass", async () => {
  const refused = unconnectedHop();
  const declarationFetch = audit({
    "accepted-pointer": { attempts: [], outcome: "accepted" },
    "redirect-outside-policy": { attempts: [refused], outcome: "rejected" },
    "remote-schema-reference": { attempts: [], outcome: "rejected" },
  });
  assert.equal(await outcome(RETRIEVAL, { declarationFetch }), "not-verified");
});
