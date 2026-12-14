// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { createPublicKey, generateKeyPairSync, sign, verify } from "node:crypto";
import type { TestContext } from "node:test";
import { test } from "node:test";
import type {
  EvidenceProfileContext,
  EvidenceProfileItem,
  EvidenceProfileSourceInput,
  EvidenceProfileSubmission,
  EvidenceProfileVerificationInput,
  TargetEvidenceProfileFixture,
} from "../src/harness/evidence-profile-fixture.ts";
import type { ResourcesFamily } from "../src/harness/families/resources.ts";
import { runFamilyAssertions } from "../src/harness/runner.ts";
import { startResourceStandIn } from "../src/harness/standins/resources.ts";
import type { EvidenceProfileFault } from "../src/harness/standins/resources-evidence-profile.ts";
import { assessPlan, buildAssessmentPlan } from "../src/report/plan.ts";
import { FAMILY_CASES } from "../src/tests/family-registry.ts";
import { PROFILE_EVIDENCE_CASE } from "../src/tests/resource-family-evidence-profile.ts";
import { PROFILE_EVIDENCE_BOTH, runProfileEvidence } from "./fixtures/profile-evidence-both.ts";
import { failedCaseOutcome, legacyRecord } from "./legacy-record-kit.ts";

const CORE_EVIDENCE_CITATION = /Core (?:4\.7|lines?)/u;
const MAPPING_ITEM = /mapping item/u;
const VERIFIER_MUTATED_VALUE = /example independent verifier.*mutated covered value/u;
const CLIENT_READS = /Client reads without an evidence profile/u;
const OWNER_READS = /Owner reads without an evidence profile/u;
const PRIVATE_VALUES = /Visible evidence value|hidden before|hidden after/u;

const mutations = [
  ["mapping-ignores-reference", ["4.7-8a", "RS-28a"]],
  ["mapping-ignores-identifier", ["4.7-8b", "RS-28a"]],
  ["serves-unknown-type", ["4.7-28.1", "RS-28a"]],
  ["skips-value-check", ["4.7-28.2a", "RS-28a"]],
  ["skips-type-claim", ["4.7-28.2b", "RS-28a"]],
  ["skips-identity-claim", ["4.7-28.2b", "RS-28a"]],
  ["skips-role-claim", ["4.7-28.2b", "RS-28a"]],
  ["skips-pointer-claim", ["4.7-28.2b", "RS-28a"]],
  ["skips-caller-binding", ["4.7-28.3", "RS-28a"]],
  ["serves-hidden-note", ["4.7-28.4", "RS-28a"]],
  ["forwards-uncheckable-item", ["4.7-29a", "RS-28c"]],
  ["selects-evidence-by-hidden-data", ["4.7-28.4", "RS-28a", "RS-28b"]],
  ["adds-item-member", ["RS-28c"]],
  ["leaves-dangling-ref", ["RS-28c"]],
  ["marks-item-verified", ["RS-28c"]],
  ["marks-item-unverified", ["RS-28c"]],
  ["attaches-tombstone-evidence", ["RS-28d"]],
  ["syncs-evidence-only-change", ["RS-28d"]],
  ["serves-client-type-to-owner", ["RS-28e"]],
] as const satisfies readonly (readonly [EvidenceProfileFault, readonly string[]])[];

const records = [
  "4.7-8a",
  "4.7-8b",
  "4.7-28.1",
  "4.7-28.2a",
  "4.7-28.2b",
  "4.7-28.3",
  "4.7-28.4",
  "4.7-29a",
  "RS-28a",
  "RS-28b",
  "RS-28c",
  "RS-28d",
  "RS-28e",
].sort((a, b) => a.localeCompare(b));

async function assessment(
  fault?: EvidenceProfileFault,
  adapt: (family: ResourcesFamily) => ResourcesFamily = (family) => family
) {
  const peer = await startResourceStandIn(undefined, undefined, fault ? { evidenceProfile: fault } : {});
  try {
    const results = await runProfileEvidence({
      families: { resources: adapt(peer) },
    });
    const report = assessPlan({
      subject: { id: "evidence fixture", version: "1", limits: [] },
      plan: buildAssessmentPlan({ roles: ["resource-server"] }),
      results,
    });
    return report.records
      .filter(({ record }) => records.includes(record.id))
      .map((row) => ({
        ...row,
        ...legacyRecord(row),
        // The case evidence decides a record whether it holds, fails or shows the duty absent.
        basis: row.state === "uncovered" ? row.why : "cases",
        assertion: results.find(({ caseId }) => row.caseIds.includes(caseId)),
      }));
  } finally {
    await peer.close();
  }
}

test("the report judges all 13 records on a resources target that produces independently checked evidence", async () => {
  assert.ok(PROFILE_EVIDENCE_BOTH.every((testCase) => FAMILY_CASES.resources?.includes(testCase)));
  const rows = await assessment();
  assert.deepEqual(
    rows.map(({ record }) => record.id).sort((a, b) => a.localeCompare(b)),
    records
  );
  for (const row of rows) {
    assert.equal(row.outcome, "pass", `${row.record.id}: ${JSON.stringify(row)}`);
    assert.equal(row.basis, "cases", row.record.id);
    // The private copy of each exchange (result.ts `wire`, kept since 4bf9f7262d) holds what the product answered and
    // never reaches a public view; everything else in the row must not show the hidden values.
    const shown = JSON.stringify(row, (key, value) => (key === "wire" ? undefined : value));
    assert.doesNotMatch(shown, PRIVATE_VALUES);
  }
});

function withoutProfile(family: ResourcesFamily) {
  const { openEvidenceProfile: _open, ...rest } = family;
  return rest;
}

function editRecordReplies(t: TestContext, edit: (row: Record<string, unknown>, bearer: string | null) => void) {
  const load = globalThis.fetch;
  t.mock.method(globalThis, "fetch", async (...args: Parameters<typeof fetch>) => {
    const reply = await load(...args);
    if (args[1]?.method !== "GET" || !reply.ok || !new URL(reply.url).pathname.includes("/records")) {
      return reply;
    }
    const body = (await reply.clone().json()) as Record<string, unknown>;
    const bearer = new Headers(args[1]?.headers).get("authorization");
    if (body.object === "record") {
      edit(body, bearer);
    } else if (Array.isArray(body.data)) {
      for (const row of body.data) {
        if (row.object === "record") {
          edit(row, bearer);
        }
      }
    }
    return Response.json(body, { status: reply.status, headers: reply.headers });
  });
}

const DELIVERY = ["4.7-28.1", "4.7-28.2a", "4.7-28.2b", "4.7-28.3", "4.7-28.4", "RS-28a", "RS-28c", "RS-28e"];

test("an inventory the adapter supplies never settles the Core-conditioned duties; only observed reads excuse the delivery duties", async () => {
  const rows = await assessment(undefined, (family) => ({
    ...withoutProfile(family),
    fixture: {
      ...family.fixture,
      evidenceTypeInventory: { source: "independent fixture evidence inventory", sha256: "a".repeat(64), types: [] },
    },
  }));
  assert.deepEqual(
    rows.map(({ record }) => record.id).sort((a, b) => a.localeCompare(b)),
    records
  );
  for (const row of rows) {
    // No HTTP answer states which evidence types the product implements, so the adapter's inventory (a label and a
    // hash) is a claim and leaves 4.7-8a, 4.7-8b, 4.7-29a and RS-28b Not verified. The delivery duties (Core 459, 466,
    // 2607) are excused only because the client and owner reads the case made served no evidence item; the tombstone is
    // observed.
    const observed = row.record.id === "RS-28d" ? "pass" : "not-verified";
    const expected = DELIVERY.includes(row.record.id) ? "not-applicable" : observed;
    assert.equal(row.outcome, expected, row.record.id);
    assert.equal(row.basis, "cases", row.record.id);
    if (expected !== "not-verified") {
      assert.match(JSON.stringify(row), CORE_EVIDENCE_CITATION, row.record.id);
    }
    if (expected === "not-applicable") {
      const wire = JSON.stringify(row);
      assert.match(wire, CLIENT_READS, row.record.id);
      assert.match(wire, OWNER_READS, row.record.id);
    }
  }
});

test("an evidence item on an owner-token read withdraws the delivery excuse: the target serves evidence it did not declare", async (t) => {
  const owner = new Set<string>();
  editRecordReplies(t, (row, bearer) => {
    if (bearer !== null && owner.has(bearer) && row.deleted !== true) {
      row.evidence = [{ id: "undeclared", type: "urn:example:unknown" }];
    }
  });
  const rows = await assessment(undefined, (family) => {
    owner.add(`Bearer ${family.ownerToken}`);
    return withoutProfile(family);
  });
  for (const id of DELIVERY) {
    assert.equal(rows.find(({ record }) => record.id === id)?.outcome, "not-verified", id);
  }
});

test("without an owner bearer the delivery duties stay Not verified: owner-token reads are unobserved", async () => {
  const rows = await assessment(undefined, (family) => {
    const { ownerToken: _owner, ...rest } = withoutProfile(family);
    return rest as ResourcesFamily;
  });
  for (const id of DELIVERY) {
    assert.equal(rows.find(({ record }) => record.id === id)?.outcome, "not-verified", id);
  }
});

test("a tombstone carrying even an empty evidence array fails Core without an evidence profile", async (t) => {
  editRecordReplies(t, (row) => {
    if (row.deleted === true) {
      row.evidence = [];
    }
  });
  const rows = await assessment(undefined, withoutProfile);
  assert.equal(rows.find(({ record }) => record.id === "RS-28d")?.outcome, failedCaseOutcome("RS-28d"));
});

test("unrelated evidence types do not affect refusal or owner policy controls for the profile", async (t) => {
  editRecordReplies(t, (row) => {
    if (!Array.isArray(row.evidence)) {
      return;
    }
    row.evidence.push({
      id: "unrelated",
      type: "urn:example:other-profile",
      attester: { role: "resource_server", id: "other" },
      covers: ["/title"],
      proof: "opaque proof from another profile",
    });
  });
  const rows = await assessment();
  assert.deepEqual(
    rows.filter(({ outcome }) => outcome !== "pass").map(({ record }) => record.id),
    []
  );
});

test("a source item served without its required mapping names the missing mapping input", async (t) => {
  editRecordReplies(t, (row) => {
    if (Array.isArray(row.evidence)) {
      row.evidence = row.evidence.filter(({ id }: { id: string }) => id !== "map-binding");
    }
  });
  const rows = await assessment();
  for (const id of ["4.7-8a", "4.7-8b"]) {
    const row = rows.find(({ record }) => record.id === id);
    assert.equal(row?.outcome, "not-verified", id);
    assert.match(row.missingInputs.join(" "), MAPPING_ITEM, id);
  }
});

test("a named verifier that accepts mutated covered values is disqualified before any target writes", async () => {
  let verifications = 0;
  let writes = 0;
  const rows = await assessment(undefined, (family) => ({
    ...family,
    openEvidenceProfile: async () => {
      const open = family.openEvidenceProfile;
      assert.ok(open);
      return {
        ...(await open()),
        profile: {
          name: "example direct profile",
          clientType: "urn:example:direct-profile",
          types: { "urn:example:direct-profile": { ownerReads: false } },
          createAttester: () => ({ publicKey: "fixture key", sign: () => "opaque proof" }),
          verifier: {
            name: "example independent verifier",
            verify: () => {
              verifications += 1;
              return Promise.resolve({ source: true });
            },
          },
        },
        writeRecord: () => {
          writes += 1;
          return Promise.resolve(false);
        },
      };
    },
  }));
  assert.ok(verifications >= 2);
  assert.equal(writes, 0);
  for (const row of rows) {
    assert.equal(row.outcome, "not-verified", row.record.id);
    assert.match(row.missingInputs.join(" "), VERIFIER_MUTATED_VALUE);
  }
});

const directClientType = "urn:example:array-proof:client";
const directOwnerType = "urn:example:array-proof:owner";
const testProfileTypes = {
  [directClientType]: { ownerReads: false },
  [directOwnerType]: { ownerReads: true },
};

function directPayload(
  { audience, stream, recordId, data }: EvidenceProfileContext,
  item: Readonly<Record<string, unknown>>,
  revision: string,
  note: string | null
) {
  const attester = item.attester as { role: string; id: string };
  const covers = item.covers as string[];
  return Buffer.from(
    JSON.stringify([
      audience.issuer,
      audience.kind,
      audience.source,
      audience.subject,
      "client" in audience ? audience.client : null,
      audience.instance,
      stream,
      recordId,
      item.id,
      item.type,
      attester.role,
      attester.id,
      covers,
      covers.map((pointer) => data[pointer.slice(1)]),
      item.refs ?? [],
      revision,
      note,
    ])
  );
}

function directAttester() {
  const keys = generateKeyPairSync("ed25519");
  const unpublished = generateKeyPairSync("ed25519");
  return {
    publicKey: keys.publicKey.export({ format: "pem", type: "spki" }),
    sign(input: EvidenceProfileSourceInput) {
      const revision = input.revision ?? "first";
      const note = input.withheldValue ?? null;
      const signature = sign(
        null,
        directPayload(input, input.item, revision, note),
        input.unpublishedKey ? unpublished.privateKey : keys.privateKey
      ).toString("base64url");
      return [revision, note, signature];
    },
  };
}

function verifyDirect({ item, sourcePublicKey, ...context }: EvidenceProfileVerificationInput) {
  const [revision, note, signature] = Array.isArray(item.proof) ? item.proof : [];
  return (
    typeof revision === "string" &&
    (note === null || typeof note === "string") &&
    typeof signature === "string" &&
    verify(
      null,
      directPayload(context, item, revision, note),
      createPublicKey(sourcePublicKey),
      Buffer.from(signature, "base64url")
    )
  );
}

function mappingPayload(context: EvidenceProfileContext, mapping: Readonly<Record<string, unknown>>, claim: unknown) {
  const { issuer, source, subject, instance, kind } = context.audience;
  return Buffer.from(
    JSON.stringify([
      issuer,
      source,
      subject,
      instance,
      kind,
      "client" in context.audience ? context.audience.client : null,
      context.stream,
      context.recordId,
      mapping.type,
      mapping.refs,
      claim,
    ])
  );
}

function arrayProofMapper() {
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  return {
    publicKey: publicKey.export({ format: "pem", type: "spki" }),
    sign(context: EvidenceProfileContext, item: EvidenceProfileItem<unknown>) {
      const mapping = {
        id: `binding-for-${item.id}`,
        type: item.type,
        attester: { role: "resource_server", id: "array-proof-mapper" },
        covers: item.covers,
        refs: [item.id],
      };
      const authenticate = (claim: unknown) =>
        sign(null, mappingPayload(context, mapping, claim), privateKey).toString("base64url");
      return { ...mapping, proof: [context.recordId, authenticate(item), authenticate(context.recordId)] };
    },
  };
}

function verifyArrayProof(input: EvidenceProfileVerificationInput) {
  const source = verifyDirect(input);
  const { mapping, mappingPublicKey } = input;
  if (!(mapping && mappingPublicKey && Array.isArray(mapping.proof))) {
    return { source };
  }
  const [identifier, referenceProof, identifierProof] = mapping.proof;
  const publicKey = createPublicKey(mappingPublicKey);
  const valid = (signature: unknown, claim: unknown) =>
    typeof signature === "string" &&
    verify(null, mappingPayload(input, mapping, claim), publicKey, Buffer.from(signature, "base64url"));
  const identifierSignature = valid(identifierProof, identifier);
  return {
    source,
    reference: Array.isArray(mapping.refs) && mapping.refs[0] === input.item.id && valid(referenceProof, input.item),
    identifier: identifier === input.recordId && identifierSignature,
    identifierSignature,
  };
}

// The stand-in supplies Core grants, records and sync. This independent test fixture serves
// the custom profile and staged items through the same decoded HTTP read path the cases observe.
function arrayProofProfile(t: TestContext, mode: "direct" | "composed" | "wrong-value" | "missing-mapping" = "direct") {
  const targetMapper = mode === "composed" || mode === "missing-mapping" ? arrayProofMapper() : undefined;
  const staged = new Map<string, readonly EvidenceProfileSubmission<unknown>[]>();
  let sourcePublicKey = "";
  let fixture: TargetEvidenceProfileFixture | undefined;
  editRecordReplies(t, (row, bearer) => {
    if (!fixture || typeof row.id !== "string" || row.deleted === true) {
      return;
    }
    const { client, clientWithBody, owner, stream } = fixture;
    const reader = [client, clientWithBody, owner].find(({ token }) => bearer === `Bearer ${token}`);
    if (!(reader && staged.has(row.id))) {
      return;
    }
    const items = staged.get(row.id) ?? [];
    const data = row.data as Record<string, unknown>;
    const context = { stream, audience: reader.audience, recordId: row.id, data };
    const evidence = items.flatMap(({ item }) => {
      const { type, refs } = item;
      const policy = testProfileTypes[type as keyof typeof testProfileTypes];
      const [, note] = Array.isArray(item.proof) ? item.proof : [];
      const canServe =
        policy &&
        (reader.audience.kind === "client" || policy.ownerReads) &&
        (!refs || refs.every((ref) => items.some((source) => source.item.id === ref))) &&
        (note === null || note === data.title) &&
        (verifyDirect({ ...context, item: { ...item }, sourcePublicKey }) ||
          (mode === "wrong-value" && item.id === "value"));
      const mapping =
        targetMapper && !(mode === "missing-mapping" && item.id === "binding")
          ? [targetMapper.sign(context, item)]
          : [];
      return canServe ? [item, ...mapping] : [];
    });
    if (evidence.length) {
      row.evidence = evidence;
    }
  });
  return (family: ResourcesFamily): ResourcesFamily => ({
    ...family,
    async openEvidenceProfile() {
      const open = family.openEvidenceProfile;
      assert.ok(open);
      fixture = {
        ...(await open()),
        profile: {
          name: "array proof profile",
          clientType: directClientType,
          ownerType: directOwnerType,
          types: testProfileTypes,
          createAttester: directAttester,
          verifier: {
            name: "array proof verifier",
            verify: (input) => {
              assert.ok(!targetMapper || input.mapping, "The composed verifier needs both items");
              return Promise.resolve(verifyArrayProof(input));
            },
          },
          ...(targetMapper && {
            composition: {
              mappingPublicKey: targetMapper.publicKey,
              createMapper: arrayProofMapper,
              findMapping: (items, sourceId) => items.find(({ id }) => id === `binding-for-${sourceId}`),
              replaceIdentifier: (mapping, id) => ({
                ...mapping,
                proof: [id, ...(Array.isArray(mapping.proof) ? mapping.proof.slice(1) : [])],
              }),
            },
          }),
        },
        registerAttester(key) {
          sourcePublicKey = key;
          return Promise.resolve(true);
        },
        submitEvidence(id, items) {
          staged.set(id, structuredClone(items));
          return Promise.resolve(true);
        },
      };
      return fixture;
    },
  });
}

test("a qualified target profile with opaque array proofs passes its applicable wire checks", async (t) => {
  const rows = await assessment(undefined, arrayProofProfile(t));
  for (const row of rows) {
    const expected = ["4.7-8a", "4.7-8b"].includes(row.record.id) ? "not-applicable" : "pass";
    assert.equal(row.outcome, expected, `${row.record.id}: ${JSON.stringify(row.missingInputs)}`);
  }
});

test("a qualified target profile with composed bindings passes all 13 wire checks", async (t) => {
  const rows = await assessment(undefined, arrayProofProfile(t, "composed"));
  for (const row of rows) {
    assert.equal(row.outcome, "pass", `${row.record.id}: ${JSON.stringify(row.missingInputs)}`);
  }
});

test("a composed target profile names the absent mapping before calling a verifier that needs it", async (t) => {
  const rows = await assessment(undefined, arrayProofProfile(t, "missing-mapping"));
  for (const id of ["4.7-8a", "4.7-8b"]) {
    const row = rows.find(({ record }) => record.id === id);
    assert.equal(row?.outcome, "not-verified", id);
    assert.match(row.missingInputs.join(" "), MAPPING_ITEM, id);
  }
});

test("the qualified target profile still fails when the resource server serves a wrong covered value", async (t) => {
  const rows = await assessment(undefined, arrayProofProfile(t, "wrong-value"));
  assert.deepEqual(
    rows
      .filter(({ outcome }) => outcome === "fail")
      .map(({ record }) => record.id)
      .sort(),
    ["4.7-28.2a", "RS-28a"].filter((id) => failedCaseOutcome(id) === "fail")
  );
});

for (const [fault, expected] of mutations) {
  test(`${fault} fails its wire observations and leaves every unrelated record passing`, async () => {
    const rows = await assessment(fault);
    const failed = rows.filter(({ outcome }) => outcome === "fail").map(({ record }) => record.id);
    const unjudged = rows.filter(({ outcome }) => outcome !== "fail" && outcome !== "pass");
    // A failed case under a MAY or plain-statement record cannot Fail it: the suite re-files that under the governing MUST.
    const filedElsewhere = expected.filter((id) => failedCaseOutcome(id) !== "fail");
    assert.deepEqual(
      failed.sort((a, b) => a.localeCompare(b)),
      expected.filter((id) => failedCaseOutcome(id) === "fail").sort((a, b) => a.localeCompare(b))
    );
    assert.deepEqual(
      unjudged
        .map(({ record, outcome }) => [record.id, outcome])
        .sort(([a], [b]) => String(a).localeCompare(String(b))),
      filedElsewhere.sort((a, b) => a.localeCompare(b)).map((id) => [id, "not-verified"])
    );
  });
}
