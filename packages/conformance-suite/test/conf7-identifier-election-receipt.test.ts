// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import test from "node:test";
import type { AuthorizationFamily } from "../src/harness/families/authorization.ts";
import { pairwiseGrantDigest as digest } from "../src/harness/pairwise-entity-table.ts";
import { runFamilyAssertions } from "../src/harness/runner.ts";
import type { ApplicabilityDeclarations } from "../src/requirements/applicability.ts";
import { assessFamiliesObserved } from "../src/suite.ts";
import { AUTHORIZATION_ADMISSION_CASES } from "../src/tests/authorization-family-admission.ts";

const fixtureDigest = digest("fixture");
const asMetadataUrl = "https://fixture.invalid/.well-known/oauth-authorization-server";
const fixture = {
  fixtureDigest,
  asMetadataUrl,
  provenance: "independent-synthetic-election" as const,
};
const primary = "primary";
const other = "other";
const proof = (label: string, clientId = primary, subject = "subject") => ({
  fixtureDigest,
  asMetadataUrl,
  issuer: "synthetic-issuer",
  subject,
  clientId,
  witnessDigest: digest(label),
});
const identifierDigest = digest("original-identifier");
const initial = {
  election: {
    ...proof("authorized-selection"),
    mode: "chosen" as const,
    authorized: true as const,
    identifierDigest,
  },
  surfaces: (["issued-grant", "approval-artifact", "retained-approval"] as const).map((kind) => ({
    ...proof(kind),
    kind,
    selectionWitnessDigest: digest("authorized-selection"),
    grantDigest: digest("initial-grant"),
    identifierDigest,
    receivingClientId: primary,
  })),
};

function direction(clientId: string, from: "pairwise" | "chosen", to: "pairwise" | "chosen") {
  const originGrantDigest = digest(`${clientId}/earlier-grant`);
  return {
    before: {
      ...proof(`${clientId}/before`, clientId),
      mode: from,
      grantDigest: originGrantDigest,
      identifierDigest,
      sequence: 1,
    },
    change: {
      ...proof(`${clientId}/change`, clientId),
      from,
      to,
      originGrantDigest,
      authorized: true as const,
      applied: true as const,
    },
    later: {
      ...proof(`${clientId}/after`, clientId),
      grantDigest: digest(`${clientId}/later-grant`),
      identifierDigest,
      sequence: 2,
      originGrantDigest,
      changeWitnessDigest: digest(`${clientId}/change`),
    },
  };
}

const chosenFirst = direction(other, "chosen", "pairwise");
const pairwiseFirst = direction(primary, "pairwise", "chosen");
const receipt = {
  ...fixture,
  initial,
  continuity: [pairwiseFirst, chosenFirst],
};

async function outcome(
  id: "7.4-4" | "7.4-5",
  identifierElectionReceipt?: AuthorizationFamily["identifierElectionReceipt"],
  applicability?: ApplicabilityDeclarations
) {
  const selected = AUTHORIZATION_ADMISSION_CASES.find(({ requirements }) => requirements[0]?.id === id);
  assert.ok(selected);
  const family = {
    kind: "authorization",
    metadataUrl: asMetadataUrl,
    client: { id: primary },
    otherClient: { id: other },
    identifierElectionReceipt,
    beforeCase: async () => assert.fail("Passive receipt evaluation must not arrange a family fixture"),
    controls: {
      setIdentifierElection: async () => assert.fail("Passive receipt evaluation must not set an election"),
      identifierForElection: async () => assert.fail("Passive receipt evaluation must not query a live fixture"),
    },
  } as unknown as AuthorizationFamily;
  const [result] = await runFamilyAssertions(selected, {
    families: { authorization: family },
    ...(applicability && { applicability }),
    disposableTarget: {
      matches: () => assert.fail("Passive receipt evaluation must not consider reaching a target"),
      open: async () => assert.fail("Passive receipt evaluation must not open a target"),
    },
  });
  assert.ok(result);
  return result.outcome;
}

test("initial election independently binds issued grant, final artifact, retained evidence and exact client", async () => {
  assert.equal(await outcome("7.4-4", { ...fixture, initial }), "pass");
  assert.equal(await outcome("7.4-5", { ...fixture, initial }), "not-run");
  const foreign = {
    ...initial,
    surfaces: initial.surfaces.map((r) => (r.kind === "approval-artifact" ? { ...r, subject: "another" } : r)),
  };
  assert.equal(await outcome("7.4-4", { ...fixture, initial: foreign }), "not-run");
  const wrong = {
    ...initial,
    surfaces: initial.surfaces
      .filter((r) => r.kind !== "retained-approval")
      .map((r) => (r.kind === "approval-artifact" ? { ...r, receivingClientId: "wrong-client" } : r)),
  };
  assert.equal(await outcome("7.4-4", { ...fixture, initial: wrong }), "fail");
});

test("later coverage proves two opposite authorized changes on exact separate same-subject lineages", async () => {
  assert.equal(await outcome("7.4-5", { ...fixture, continuity: receipt.continuity }), "pass");
  assert.equal(await outcome("7.4-4", { ...fixture, continuity: receipt.continuity }), "not-run");
  assert.equal(await outcome("7.4-5", { ...fixture, continuity: [pairwiseFirst] }), "not-run");
  assert.equal(
    await outcome("7.4-5", {
      ...fixture,
      continuity: [
        pairwiseFirst,
        {
          ...chosenFirst,
          later: {
            ...chosenFirst.later,
            originGrantDigest: pairwiseFirst.before.grantDigest,
          },
        },
      ],
    }),
    "not-run"
  );
  assert.equal(
    await outcome("7.4-5", {
      ...fixture,
      continuity: [
        pairwiseFirst,
        {
          ...chosenFirst,
          later: {
            ...chosenFirst.later,
            identifierDigest: digest("different-identifier"),
          },
        },
      ],
    }),
    "fail"
  );
});

test("credible sourced absence is distinct from no capture or a contradictory verified election", async () => {
  const absent = {
    approvalCapabilities: {
      "identifier-election": {
        kind: "verified-metadata",
        source: "synthetic fixture metadata",
        sha256: digest("verified-absence"),
        supported: false,
        observedSupported: false,
      },
    },
  } as const satisfies ApplicabilityDeclarations;
  assert.equal(await outcome("7.4-4"), "not-run");
  assert.equal(await outcome("7.4-4", undefined, absent), "not-applicable");
  assert.equal(await outcome("7.4-5", receipt, absent), "fail");
});

test("the assessment entry point does not invoke a begin-family hook on a passive election record", async () => {
  const probe = AUTHORIZATION_ADMISSION_CASES.find(({ requirements }) => requirements[0]?.id === "7.4-4");
  assert.ok(probe);
  const family: AuthorizationFamily = {
    kind: "authorization",
    limits: [],
    metadataUrl: asMetadataUrl,
    client: { id: primary, redirectUri: "https://fixture.invalid/callback" },
    identifierElectionReceipt: receipt,
    request: async () => assert.fail("Assessment must not send an authorization request for a receipt-only case"),
  };
  const target = {
    targetId: "synthetic-fixture",
    targetVersion: "fixture-pin",
    limits: [],
    families: { authorization: family },
    beginFamilyCase: async () => assert.fail("Assessment of a receipt-only record cannot begin a target family"),
  };
  const result = await assessFamiliesObserved(target, ["authorization-server"], {
    rerun: { caseIds: new Set([probe.caseId]) },
  });
  assert.equal(result.family.length, 1);
  assert.equal(result.family[0]?.results[0]?.outcome, "pass");
});
