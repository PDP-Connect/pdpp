// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import type { TargetAdapter } from "../src/harness/adapter.ts";
import { EVIDENCE_PROFILE_V1 } from "../src/harness/evidence-profile-fixture.ts";
import type { FamilyAdapters } from "../src/harness/family.ts";
import { makeContext, runCase, runFamilyAssertions } from "../src/harness/runner.ts";
import { startResourceStandIn } from "../src/harness/standins/resources.ts";
import { assessPlan, buildAssessmentPlan } from "../src/report/plan.ts";
import { requirementRecord } from "../src/requirements/records/index.ts";
import { SelfTestAdapter } from "../src/targets/self-test-adapter.ts";
import { registeredFamilyCaseList, registeredFamilyCases } from "../src/tests/family-registry.ts";
import { createProfileAttester } from "../src/tests/profile-evidence-attester.ts";
import { SEPARATED_INTROSPECTION_CASES } from "../src/tests/separated-introspection.ts";
import { legacyDetail, legacyOutcomeName } from "./legacy-outcome-kit.ts";
import { legacyRecord } from "./legacy-record-kit.ts";

const ISSUED_HANDLE = /Requires a normal issued Core client grant with the handle/u;
const RESOURCES_FAMILY = /The resources family/u;
const RECORD_OR_PRODUCER = /record|producer/iu;
const CONTEXT_OR_REVISION = /contexts|revision/iu;
const PURPOSE = "https://pdpp.dev/purpose/personalization";
const DATA_ACCESS = "https://pdpp.dev/data-access";
const syntheticSubject = { id: "synthetic-offline-observation", version: "1", limits: [] } as const;

async function assessed(id: string, families: Partial<FamilyAdapters>) {
  const record = requirementRecord(id);
  const plan = buildAssessmentPlan({
    roles: [record.role],
    artifacts: record.role === "source-declaration" ? ["source-declaration"] : [],
    records: [record],
    cases: registeredFamilyCases().filter(({ requirement }) => requirement.id === id),
    notTested: [],
  });
  const selected = new Set(plan.cases.map(({ caseId }) => caseId));
  const registered = registeredFamilyCaseList().filter((probe) =>
    probe.requirements.some(
      ({ id: candidate }) => candidate === id && (selected.has(probe.caseId) || selected.has(`${probe.caseId}@${id}`))
    )
  );
  const results = (await Promise.all(registered.map((probe) => runFamilyAssertions(probe, { families }))))
    .flat()
    .filter(({ caseId }) => selected.has(caseId));
  return assessPlan({ subject: syntheticSubject, plan, results }).records.find(({ record: entry }) => entry.id === id);
}

function authored(terms: Readonly<Record<string, unknown>>) {
  const request = {
    method: "POST",
    path: "/par",
    rawBody: new URLSearchParams({
      authorization_details: JSON.stringify([{ type: DATA_ACCESS, purpose_code: PURPOSE, ...terms }]),
    }).toString(),
    responseStatus: 201,
  };
  return {
    kind: "heldData",
    limits: [],
    openClient: () => {
      throw new Error("These observations must never open a client.");
    },
    observedSelectionExchanges: [{ origin: "synthetic-fixture", request }],
  } as const;
}

test("the Appendix A description is decided from the sent authorization detail, not a maker statement", async () => {
  const text = "Synthetic text for the fixture's recommendation";
  const result = await assessed("6.L1091-1", { heldData: authored({ purpose_description: text }) });
  assert.equal(legacyOutcomeName(legacyRecord(result).outcome), "pass");
  assert.equal(result?.state, "selected");
  assert.ok(!JSON.stringify(result).includes(text));
});

test("omission of a description on an observed Appendix A request is a permitted omission of a recommendation, not a failure", async () => {
  const result = await assessed("6.L1091-1", { heldData: authored({}) });
  assert.equal(legacyOutcomeName(legacyRecord(result).outcome), "pass");
  assert.equal(result?.record.level, "should");
});

test("an identical normalized synthetic retention commitment is an advisory against the no-duplicate recommendation, not a failure", async () => {
  const result = await assessed("6.R1057-2", {
    heldData: authored({
      retention: { max_duration: "P90D", on_expiry: "delete" },
      client_claims: { commitments: [" Deleted   within 90 days. "] },
    }),
  });
  assert.equal(legacyOutcomeName(legacyRecord(result).outcome), "not-verified");
  assert.equal(result?.state, "selected");
});

test("a duplicate calibrated access-mode commitment is an advisory, and arbitrary prose is not interpreted", async () => {
  const duplicate = await assessed("6.R1057-2", {
    heldData: authored({
      access_mode: "single_use",
      client_claims: { commitments: [" One fixed read window. "] },
    }),
  });
  const unclear = await assessed("6.R1057-2", {
    heldData: authored({
      access_mode: "single_use",
      client_claims: { commitments: ["Synthetic uncalibrated disclosure language."] },
    }),
  });
  assert.equal(legacyOutcomeName(legacyRecord(duplicate).outcome), "not-verified");
  assert.equal(legacyOutcomeName(legacyRecord(unclear).outcome), "not-verified");
});

test("a sent structured retention term without a duplicate free-text commitment is observed, not attested", async () => {
  const result = await assessed("6.R1057-2", {
    heldData: authored({ retention: { max_duration: "P90D", on_expiry: "delete" } }),
  });
  assert.equal(legacyOutcomeName(legacyRecord(result).outcome), "pass");
  assert.equal(result?.state, "selected");
});

function coLocated(): TargetAdapter {
  const adapter = new SelfTestAdapter();
  return Object.assign(adapter, {
    capabilities: { ...adapter.capabilities, separatedDeployment: false },
    applicability: {
      topology: {
        state: "co-located" as const,
        evidence: [
          {
            kind: "role-manifest" as const,
            observedState: "co-located" as const,
            sha256: "a".repeat(64),
            source: "synthetic role manifest",
          },
        ],
      },
    },
  });
}

test("co-location still requires independently observed client grant binding", async (t) => {
  const probe = SEPARATED_INTROSPECTION_CASES.find(({ caseId }) =>
    caseId.endsWith("/separated-core-client-context-carries-approved-bindings")
  );
  assert.ok(probe);
  const peer = await startResourceStandIn();
  t.after(() => peer.close());
  let issuedStatus: number | undefined;
  const grant: typeof peer.grant = async (selection) => {
    const issued = await peer.grant(selection);
    issuedStatus = issued.issuanceCapture?.status;
    // Successful issuance alone does not supply an independently observed binding.
    return { ...issued, handles: {} };
  };
  const adapter = coLocated();
  // Only this fixture instance exposes the ordinary resources family. The class getter stays unchanged.
  Object.defineProperty(adapter, "families", {
    value: {
      resources: {
        ...peer,
        grant,
        introspection: { ...peer.introspection, introspect: async () => ({ status: 200, body: { active: true } }) },
      },
    },
  });
  const result = await runCase(probe, makeContext(adapter, []));
  assert.equal(issuedStatus, 200, "the local route must reach successful ordinary issuance");
  assert.equal(legacyOutcomeName(result.outcome), "not-verified", probe.caseId);
  assert.match(legacyDetail(result), ISSUED_HANDLE);
});

test("co-location still requires a resources family for the observable typed window", async () => {
  const probe = SEPARATED_INTROSPECTION_CASES.find(({ caseId }) =>
    caseId.endsWith("/separated-date-window-uses-introspected-constraint")
  );
  assert.ok(probe);
  const result = await runCase(probe, makeContext(coLocated(), []));
  assert.equal(legacyOutcomeName(result.outcome), "not-verified", probe.caseId);
  assert.match(legacyDetail(result), RESOURCES_FAMILY);
});

test("an explicitly separated record remains Not applicable under independently verified co-location", async () => {
  const probe = SEPARATED_INTROSPECTION_CASES.find(({ caseId }) =>
    caseId.endsWith("/separated-sparse-read-takes-the-floor-only-from-the-introspected-grant")
  );
  assert.ok(probe);
  // 8.3-10, the separated-only record, has its own case; 8.3-16, which every deployment owes, is measured in another.
  const result = await runCase(probe, makeContext(coLocated(), []));
  assert.equal(legacyOutcomeName(result.outcome), "not-applicable");
  assert.equal(result.applicability?.condition?.coreLine, 1991);
});

const SYNTHETIC_SOURCE = "https://fixture.invalid/snapshots";
const REVISION = "synthetic-declaration-v1";
const PERIOD_STREAM = "synthetic_periods";
const DERIVED_STREAM = "synthetic_highlights";
const PERIOD_FIELD = "period_day";
const CONTENT_FIELD = "constituent_days";
const PERIOD_FIELDS = {
  consent_time_field: PERIOD_FIELD,
  schema: { properties: { [PERIOD_FIELD]: { type: "string", format: "date" } } },
};
const declaredStream = (name: string) => ({ name, ...PERIOD_FIELDS });
const declaration = (streams: readonly Readonly<Record<string, unknown>>[], version = REVISION) => ({
  source: { id: SYNTHETIC_SOURCE, kind: "connector" },
  declaration_version: version,
  streams,
});

function capturedPeriod(flag: boolean | undefined, servedDays: readonly string[], producerDays = servedDays) {
  const stream = {
    ...declaredStream(PERIOD_STREAM),
    ...(flag === undefined ? {} : { consent_time_content_may_exceed: flag }),
  };
  const record = {
    object: "record",
    id: "synthetic-period",
    instance_id: "synthetic-owner-instance",
    stream: PERIOD_STREAM,
    data: { [PERIOD_FIELD]: "2026-02-01", [CONTENT_FIELD]: servedDays },
  };
  return {
    kind: "sourceArtifacts",
    limits: [],
    declaration: declaration([stream]),
    observedPeriodRecords: [
      {
        origin: "synthetic-fixture",
        sourceId: SYNTHETIC_SOURCE,
        declarationVersion: REVISION,
        ownerPage: { status: 200, body: { object: "list", has_more: false, data: [record] } },
        content: {
          recordId: record.id,
          instanceId: record.instance_id,
          stream: PERIOD_STREAM,
          field: CONTENT_FIELD,
          times: producerDays,
        },
      },
    ],
  } as const;
}

test("the source declaration flag fails when an observed period record really contains outside time", async () => {
  const result = await assessed("5.6-4", {
    sourceArtifacts: capturedPeriod(undefined, ["2026-02-01", "2026-02-02"]),
  });
  assert.equal(legacyOutcomeName(legacyRecord(result).outcome), "fail");
  assert.equal(result?.state, "selected");
  assert.ok(!JSON.stringify(result).includes("synthetic-period"));
});

test("the source declaration flag passes for the independently observed outside-content sample", async () => {
  const result = await assessed("5.6-4", {
    sourceArtifacts: capturedPeriod(true, ["2026-02-01", "2026-02-02"]),
  });
  assert.equal(legacyOutcomeName(legacyRecord(result).outcome), "pass");
});

test("the declaration flag itself cannot prove the condition, nor can a mismatched producer record", async () => {
  const result = await assessed("5.6-4", {
    sourceArtifacts: capturedPeriod(true, ["2026-02-01"], ["2026-02-01", "2026-02-02"]),
  });
  assert.equal(legacyOutcomeName(legacyRecord(result).outcome), "not-verified");
  assert.match(legacyRecord(result).missingInputs[0] ?? "", RECORD_OR_PRODUCER);
});

function sourceSnapshots(dynamic: boolean, mixedRevisions = false) {
  const published = [declaredStream(PERIOD_STREAM), ...(dynamic ? [] : [declaredStream(DERIVED_STREAM)])];
  const frozen = [declaredStream(PERIOD_STREAM), declaredStream(DERIVED_STREAM)];
  const context = (id: string, streams: readonly Readonly<Record<string, unknown>>[], version = REVISION) => ({
    origin: "synthetic-fixture" as const,
    contextId: id,
    observedDerivedStream: DERIVED_STREAM,
    declarationRead: { status: 200, body: declaration(streams, version) },
  });
  return {
    kind: "sourceArtifacts",
    limits: [],
    declaration: declaration(published),
    observedDerivedDeclarations: [
      context("independent-context-a", frozen),
      context(
        "independent-context-b",
        mixedRevisions ? published : frozen,
        mixedRevisions ? "different-revision" : REVISION
      ),
    ],
  } as const;
}

test("a derived stream observed in independent contexts but absent from the pre-existing declaration fails", async () => {
  const result = await assessed("S12-predicate-based-grant-scoping-4-m", {
    sourceArtifacts: sourceSnapshots(true),
  });
  assert.equal(legacyOutcomeName(legacyRecord(result).outcome), "fail");
  assert.equal(result?.state, "selected");
});

test("same-revision independently captured declarations can establish a statically declared derived stream", async () => {
  const result = await assessed("S12-predicate-based-grant-scoping-4-m", {
    sourceArtifacts: sourceSnapshots(false),
  });
  assert.equal(legacyOutcomeName(legacyRecord(result).outcome), "pass");
});

test("different declaration revisions cannot settle the static declaration observation", async () => {
  const result = await assessed("S12-predicate-based-grant-scoping-4-m", {
    sourceArtifacts: sourceSnapshots(false, true),
  });
  assert.equal(legacyOutcomeName(legacyRecord(result).outcome), "not-verified");
  assert.match(legacyRecord(result).missingInputs[0] ?? "", CONTEXT_OR_REVISION);
});

const PROBE_EVIDENCE = "synthetic-cover-proof";
const PROOF_ID = "synthetic-proof-record";
const PROOF_STREAM = "synthetic_proof_stream";
const AUDIENCE = {
  kind: "client",
  client: "synthetic-client",
  instance: "synthetic-client-instance",
  issuer: "https://fixture.invalid/issuer",
  source: "https://fixture.invalid/source",
  subject: "synthetic-subject",
} as const;

function capturedClientProof(sampleAccepted: boolean, positiveReadback = true, differentInstance = false) {
  const attester = createProfileAttester();
  const original = "Synthetic value certified by the fixture";
  const changed = "Different synthetic observation";
  const { item } = attester.attest({
    stream: PROOF_STREAM,
    id: PROOF_ID,
    audience: AUDIENCE,
    value: original,
    item: { id: PROBE_EVIDENCE },
  });
  const capture = (title: string, accepted: boolean, instanceId: string = AUDIENCE.instance) => ({
    peerRead: {
      status: 200,
      body: {
        object: "record",
        id: PROOF_ID,
        instance_id: instanceId,
        stream: PROOF_STREAM,
        data: { id: PROOF_ID, title },
        evidence: [item],
      },
    },
    disposition: {
      id: PROOF_ID,
      instanceId,
      stream: PROOF_STREAM,
      verifiedEvidenceIds: accepted ? [PROBE_EVIDENCE] : [],
    },
  });
  return {
    ...authored({}),
    observedEvidenceChecks: [
      {
        origin: "synthetic-fixture",
        profileSha256: EVIDENCE_PROFILE_V1.sha256,
        audience: AUDIENCE,
        attesterPublicKey: attester.publicKey,
        control: capture(original, positiveReadback),
        sample: capture(changed, sampleAccepted, differentInstance ? "synthetic-other-instance" : AUDIENCE.instance),
      },
    ],
  } as const;
}

const PINNED_CONTROL = /control|positive|fixture|same record/iu;

test("the client evidence requirement fails on observed reliance after a covered value no longer authenticates", async () => {
  const result = await assessed("4.7-35", { heldData: capturedClientProof(true) });
  assert.equal(legacyOutcomeName(legacyRecord(result).outcome), "fail");
  assert.equal(result?.state, "selected");
  assert.ok(!JSON.stringify(result).includes(PROBE_EVIDENCE));
});

test("the client evidence requirement credits a genuine pinned covered-value control, not verification internals", async () => {
  const result = await assessed("4.7-35", { heldData: capturedClientProof(false) });
  assert.equal(legacyOutcomeName(legacyRecord(result).outcome), "pass");
  assert.equal(result?.state, "selected");
});

test("a client ignoring both proof arms or reading another context does not earn verification credit", async () => {
  const withoutPositive = await assessed("4.7-35", { heldData: capturedClientProof(false, false) });
  const wrongInstance = await assessed("4.7-35", { heldData: capturedClientProof(false, true, true) });
  for (const result of [withoutPositive, wrongInstance]) {
    assert.equal(legacyOutcomeName(legacyRecord(result).outcome), "not-verified");
    assert.match(legacyRecord(result).missingInputs[0] ?? "", PINNED_CONTROL);
  }
});
