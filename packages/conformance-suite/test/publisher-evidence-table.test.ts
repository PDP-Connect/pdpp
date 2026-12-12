// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import type { PublisherDocumentsFamily, PublisherProcedureBindings } from "../src/harness/families/publisher-documents.ts";
import type { ProcessingClaims } from "../src/harness/processing-lifecycle.ts";
import { assertionId, runFamilyAssertions } from "../src/harness/runner.ts";
import { PUBLISHER_DOCUMENT_CASES } from "../src/publisher/cases.ts";
import { object, rows, sha256 } from "../src/publisher/finding.ts";
import { PROCESSING_PROFILE_RULES } from "../src/publisher/processing-profile.ts";
import { evidenceProfileReferences, processingProfileReferences } from "../src/publisher/procedure-reference.ts";
import { referenceTargets } from "../src/publisher/reference.ts";
import type { Role } from "../src/requirements/catalog.ts";
import { assessFamiliesObserved } from "../src/suite.ts";

// The independent review's expected outcomes and reason codes.
// C7-6 g/bound-actual-absence preserves the disputed expectation. Core 2682 has no absence trigger.
const table = `7.3-11	a/bound-valid	pass	-
7.3-11	b/wrong-subject	not-run	input:publisher-subject-mismatch
7.3-11	c/no-subject	not-run	input:publisher-subject-missing
7.3-11	d/no-document	not-run	-
7.3-11	e/bad-outer-encoding	fail	-
7.3-11	e/bad-inner-shape	fail	-
7.3-11	f/mixed-inner	fail	-
7.3-11	g/self-vouching-absence	not-run	input:publisher-independent-inventory-missing
7.3-11	g/bound-actual-absence	not-applicable	-
7.3-11	i/standalone-unbound	not-run	input:publisher-subject-missing
7.3-11	l/valid-partial	not-run	-
7.3-11	m/synthetic-only	not-run	-
7.8-2	a/bound-valid	pass	-
7.8-2	b/wrong-subject	not-run	input:publisher-subject-mismatch
7.8-2	c/no-subject	not-run	input:publisher-subject-missing
7.8-2	d/no-document	not-run	-
7.8-2	e/bad-outer-encoding	fail	-
7.8-2	e/bad-inner-shape	fail	-
7.8-2	f/mixed-inner	fail	-
7.8-2	g/self-vouching-absence	not-run	input:publisher-independent-inventory-missing
7.8-2	g/bound-actual-absence	not-applicable	-
7.8-2	i/standalone-unbound	not-run	input:publisher-subject-missing
7.8-2	l/valid-partial	not-run	-
7.8-2	m/synthetic-only	not-run	-
8.17-2	a/bound-valid	pass	-
8.17-2	b/wrong-subject	not-run	input:publisher-subject-mismatch
8.17-2	c/no-subject	not-run	input:publisher-subject-missing
8.17-2	d/no-document	not-run	-
8.17-2	e/bad-outer-encoding	fail	-
8.17-2	e/bad-inner-shape	fail	-
8.17-2	f/mixed-inner	fail	-
8.17-2	g/self-vouching-absence	not-run	input:publisher-independent-inventory-missing
8.17-2	g/bound-actual-absence	not-applicable	-
8.17-2	i/standalone-unbound	not-run	input:publisher-subject-missing
8.17-2	l/valid-partial	not-run	-
8.17-2	m/synthetic-only	not-run	-
C7-6	a/bound-valid	pass	-
C7-6	b/wrong-subject	not-run	input:publisher-subject-mismatch
C7-6	c/no-subject	not-run	input:publisher-subject-missing
C7-6	d/no-document	not-run	-
C7-6	e/bad-outer-encoding	fail	-
C7-6	e/bad-inner-shape	fail	-
C7-6	f/mixed-inner	fail	-
C7-6	g/self-vouching-absence	not-run	input:publisher-independent-inventory-missing
C7-6	g/bound-actual-absence	not-applicable	-
C7-6	l/valid-partial	not-run	-
6.8-9	a/bound-executable	pass	-
6.8-9	b/wrong-procedure-subject	not-run	input:publisher-subject-mismatch
6.8-9	d/absent-procedure	not-run	-
6.8-9	e/malformed-bound-procedure	fail	-
6.8-9	h/executable-input-only	not-run	input:publisher-subject-missing
6.8-9	i/observation-cli-is-not-a-procedure	not-run	-
6.8-9	m/document-cannot-excuse-procedure	not-run	input:publisher-independent-inventory-missing
6.8-10	a/bound-executable	pass	-
6.8-10	b/wrong-procedure-subject	not-run	input:publisher-subject-mismatch
6.8-10	d/absent-procedure	not-run	-
6.8-10	e/malformed-bound-procedure	fail	-
6.8-10	h/executable-input-only	not-run	input:publisher-subject-missing
6.8-10	i/observation-cli-is-not-a-procedure	not-run	-
6.8-10	m/document-cannot-excuse-procedure	not-run	input:publisher-independent-inventory-missing
6.8-12a	a/bound-executable	pass	-
6.8-12a	b/wrong-procedure-subject	not-run	input:publisher-subject-mismatch
6.8-12a	d/absent-procedure	not-run	-
6.8-12a	e/malformed-bound-procedure	fail	-
6.8-12a	h/executable-input-only	not-run	input:publisher-subject-missing
6.8-12a	i/observation-cli-is-not-a-procedure	not-run	-
6.8-12a	m/document-cannot-excuse-procedure	not-run	input:publisher-independent-inventory-missing
4.7-5	a/bound-executable	pass	-
4.7-5	c/unbound-profile	not-run	input:publisher-subject-missing
4.7-5	d/no-observation	not-run	-
4.7-5	e/bad-procedure-evidence	fail	-
4.7-6	a/bound-executable	pass	-
4.7-6	c/unbound-profile	not-run	input:publisher-subject-missing
4.7-6	d/no-observation	not-run	-
4.7-6	e/bad-procedure-evidence	fail	-
4.7-7	a/bound-executable	pass	-
4.7-7	c/unbound-profile	not-run	input:publisher-subject-missing
4.7-7	d/no-observation	not-run	-
4.7-7	e/bad-procedure-evidence	fail	-
4.7-34	a/bound-executable	pass	-
4.7-34	c/unbound-profile	not-run	input:publisher-subject-missing
4.7-34	d/no-observation	not-run	-
4.7-34	e/bad-procedure-evidence	fail	-
4.7-30a	a/bound-executable	pass	-
4.7-30a	c/unbound-profile	not-run	input:publisher-subject-missing
4.7-30a	d/no-observation	not-run	-
4.7-30a	e/bad-procedure-evidence	fail	-
4.7-30b	a/bound-executable	pass	-
4.7-30b	c/unbound-profile	not-run	input:publisher-subject-missing
4.7-30b	d/no-observation	not-run	-
4.7-30b	e/bad-procedure-evidence	fail	-
4.7-30c	a/bound-executable	pass	-
4.7-30c	c/unbound-profile	not-run	input:publisher-subject-missing
4.7-30c	d/no-observation	not-run	-
4.7-30c	e/bad-procedure-evidence	fail	-
4.7-30d	a/bound-executable	pass	-
4.7-30d	c/unbound-profile	not-run	input:publisher-subject-missing
4.7-30d	d/no-observation	not-run	-
4.7-30d	e/bad-procedure-evidence	fail	-
4.7-30h	a/bound-executable	pass	-
4.7-30h	c/unbound-profile	not-run	input:publisher-subject-missing
4.7-30h	d/no-observation	not-run	-
4.7-30h	e/bad-procedure-evidence	fail	-
C2-2	k/report-asserts-role-absence	not-run	input:publisher-independent-role-evidence-missing
C2-2	k/claimed-role-absent	not-applicable	-
C2-2	k/claim-and-report-conflict	fail	-
C2-3	k/report-asserts-role-absence	not-run	input:publisher-independent-role-evidence-missing
C2-3	k/claimed-role-absent	not-applicable	-
C2-3	k/claim-and-report-conflict	fail	-
C8-4	k/report-asserts-role-absence	not-run	input:publisher-independent-role-evidence-missing
C8-4	k/claimed-role-absent	not-applicable	-
C8-4	k/claim-and-report-conflict	fail	-
C8-5	k/report-asserts-role-absence	not-run	input:publisher-independent-role-evidence-missing
C8-5	k/claimed-role-absent	not-applicable	-
C8-5	k/claim-and-report-conflict	fail	-
7.3-11	j/unknown-routing-neighbour	pass	-
unknown-routing-key	j/unregistered-clause	suite-error	suite-error`;

const subject = { id: "reference-client", version: "1" };
const wrongSubject = { ...subject, version: "different-revision" };
const references = referenceTargets();
const json = (value: unknown) => Buffer.from(JSON.stringify(value));
const emptyFamily = { kind: "publisherDocuments", limits: [] } as const;
const profileClauses = ["7.3-11", "7.8-2", "8.17-2"];
const evidenceTwins: Readonly<Record<string, string>> = {
  "4.7-5": "issuer-not-bound",
  "4.7-6": "owner-and-client-contexts-merged",
  "4.7-7": "identifiers-without-namespace",
  "4.7-34": "type-not-authenticated",
  "4.7-30a": "no-canonical-form",
  "4.7-30b": "hidden-value-in-proof",
  "4.7-30c": "shared-record-counter",
  "4.7-30d": "shared-record-counter",
  "4.7-30h": "owner-reads-unanswered",
};

function referenceDocument(target: string) {
  const reference = references[target]?.conforming;
  assert.ok(reference, target);
  return object(JSON.parse(reference.bytes.toString()));
}

function inventoryFor(clause: string, present: boolean) {
  const document = JSON.stringify({ [clause]: present });
  return { binding: "reference-companion-binding", deploymentSha256: sha256("reference deployment manifest"), document };
}

type Inventory = ReturnType<typeof inventoryFor>;
interface Fixture {
  readonly family: PublisherDocumentsFamily;
  readonly inventory?: Inventory;
  readonly procedures?: PublisherProcedureBindings;
  readonly roles?: readonly Role[];
}

function malformedEvidence(id: string, evidence: Record<string, unknown>, mixed: boolean) {
  switch (id) {
    case "7.3-11": {
      const children = rows(evidence.children);
      return mixed ? { ...evidence, children: [children[0], { ...children[1], dispatch: null }] } : { children: false };
    }
    case "7.8-2":
      return { ...(mixed && evidence), "cached-read": { before: { at: "yesterday" } } };
    default:
      return { ...(mixed && evidence), companion: { inside: { httpStatus: "200" } } };
  }
}

function profileFixture(id: string, state: string): Fixture {
  const clause = id === "unknown-routing-key" ? "7.3-11" : id;
  const reference = referenceDocument(`profile-${clause}`);
  const evidence = object(reference.evidence);
  const absence = state.startsWith("g/");
  const inventory = inventoryFor(clause, !absence);
  const document = {
    ...reference,
    subject: state === "b/wrong-subject" ? wrongSubject : state === "c/no-subject" ? undefined : subject,
    provenance: state === "m/synthetic-only" ? "synthetic" : "deployment",
    applicability: absence ? "not-applicable" : "applicable",
    profile: { ...object(reference.profile), featureInventorySha256: sha256(inventory.document) },
    evidence: absence
      ? { featureInventory: inventory.document }
      : state === "f/mixed-inner" || state === "e/bad-inner-shape"
        ? malformedEvidence(clause, evidence, state === "f/mixed-inner")
        : state === "l/valid-partial" ? {} : evidence,
  };
  const bytes = state === "e/bad-outer-encoding" ? Buffer.from([0xff]) : json(document);
  const files = state === "d/no-document" ? {} : { [clause]: bytes };
  if (state.startsWith("j/")) {
    files["unregistered-clause"] = bytes;
  }
  return {
    family: { ...emptyFamily, profileObservations: files },
    ...(state === "a/bound-valid" || state === "g/bound-actual-absence" ? { inventory } : {}),
  };
}

function registryFixture(state: string): Fixture {
  if (state === "d/no-document") {
    return { family: emptyFamily };
  }
  const entry = referenceDocument("registry-entry");
  const absence = state.startsWith("g/");
  const inventory = inventoryFor("C7-6", !absence);
  const malformed = state === "e/bad-inner-shape" || state === "f/mixed-inner";
  const registryEntry = state === "e/bad-outer-encoding"
    ? json([entry])
    : json({
      ...(state === "e/bad-inner-shape" ? {} : entry),
      subject: state === "b/wrong-subject" ? wrongSubject : state === "c/no-subject" ? undefined : subject,
      ...(malformed && { cessationMs: { milliseconds: 1_000 } }),
      ...((absence || state === "l/valid-partial") && { cessationMs: undefined }),
      ...(absence && {
        applicability: "not-applicable",
        deploymentSha256: inventory.deploymentSha256,
        featureInventorySha256: sha256(inventory.document),
        featureInventory: inventory.document,
      }),
    });
  return {
    family: { ...emptyFamily, registryEntry },
    ...(state === "a/bound-valid" || state === "g/bound-actual-absence" ? { inventory } : {}),
  };
}

function processingFixture(id: string, state: string): Fixture {
  if (state === "d/absent-procedure") {
    return { family: emptyFamily };
  }
  if (state === "m/document-cannot-excuse-procedure") {
    const inventory = inventoryFor(id, false);
    return { family: { ...emptyFamily, profileObservations: {
      [id]: json({
        formatVersion: 1, clauseId: id, subject, applicability: "not-applicable",
        profile: { featureInventorySha256: sha256(inventory.document) },
        evidence: { featureInventory: inventory.document },
      }),
    } } };
  }
  const reference = processingProfileReferences().conforming?.profile;
  assert.ok(reference);
  let profile = reference;
  if (state === "e/malformed-bound-procedure") {
    if (id === "6.8-9") {
      profile = { ...reference, registration: { cessationMs: "one hour" as unknown as number } };
    } else {
      const verifier = reference.verifier;
      profile = { ...reference, verifier: {
        ...verifier,
        async verify(...args) {
          const claims = await verifier.verify(...args);
          if (id === "6.8-10" && claims === null) {
            return { expiresAt: "invalid" } as unknown as ProcessingClaims;
          }
          return claims && id === "6.8-12a" ? { ...claims, acquisitionGrantId: "malformed-grant-reference" } : claims;
        },
      } };
    }
  }
  return {
    family: { ...emptyFamily, processingProfile: profile },
    ...(state !== "h/executable-input-only" && {
      procedures: { processingProfile: { profile, subject: state === "b/wrong-procedure-subject" ? wrongSubject : subject } },
    }),
  };
}

function evidenceFixture(id: string, state: string): Fixture {
  if (state === "d/no-observation") {
    return { family: emptyFamily };
  }
  const variant = state === "e/bad-procedure-evidence" ? evidenceTwins[id] : "conforming";
  assert.ok(variant);
  const reference = evidenceProfileReferences()[variant];
  assert.ok(reference);
  const { profile } = reference;
  return {
    family: { ...emptyFamily, evidenceProfile: profile },
    ...(state !== "c/unbound-profile" && { procedures: { evidenceProfile: { subject, profile } } }),
  };
}

function reportFixture(state: string): Fixture {
  const report = json({ target: { ...subject, roles: ["authorization-server"] }, section9Scenarios: [] });
  const family = { ...emptyFamily, report };
  if (state === "k/report-asserts-role-absence") {
    return { family };
  }
  return { family, roles: [state === "k/claimed-role-absent" ? "authorization-server" : "client"] };
}

function readCli(id: string, bytes: Uint8Array) {
  const dir = mkdtempSync(join(tmpdir(), "publisher-table-"));
  try {
    const path = join(dir, "observations.json");
    writeFileSync(path, bytes);
    const cli = fileURLToPath(new URL("../src/profile-publisher-cli.ts", import.meta.url));
    const result = spawnSync(process.execPath, ["--import", "tsx", cli, "--observations", path], { encoding: "utf8" });
    assert.ifError(result.error);
    assert.equal(result.status, 2);
    const diagnostic = JSON.parse(result.stdout);
    assert.equal(diagnostic.kind, "document-inspection");
    assert.equal(diagnostic.runVerdict, false);
    if (PROCESSING_PROFILE_RULES.some((rule) => rule === id)) {
      assert.equal(diagnostic.inspection.reason, "invalid-or-unsupported-observation");
    }
    return diagnostic.deployment as { outcome: string; reason?: { code: string } };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function fixtureFor(id: string, state: string): Fixture {
  if (id === "C7-6") {
    return registryFixture(state);
  }
  if (profileClauses.includes(id) || id === "unknown-routing-key") {
    return profileFixture(id, state);
  }
  if (id.startsWith("6.8-")) {
    return processingFixture(id, state);
  }
  return id.startsWith("4.7-") ? evidenceFixture(id, state) : reportFixture(state);
}

async function runCell(id: string, state: string) {
  if (state === "i/standalone-unbound") {
    const { family } = profileFixture(id, "g/self-vouching-absence");
    const bytes = family.profileObservations?.[id];
    assert.ok(bytes);
    return readCli(id, bytes);
  }
  if (state === "i/observation-cli-is-not-a-procedure") {
    return readCli(id, json({ ...referenceDocument("profile-7.3-11"), clauseId: id }));
  }
  const { family, inventory, procedures, roles } = fixtureFor(id, state);
  const target = {
    targetId: subject.id,
    targetVersion: subject.version,
    families: { publisherDocuments: family },
    ...(inventory && {
      reviewIdentity: { deploymentSha256: inventory.deploymentSha256, adapterFixtureSha256: sha256("publisher kit") },
      captureProfileFeatureInventory: () => Promise.resolve(inventory),
    }),
    ...(procedures && { publisherProcedureBindings: procedures }),
  };
  const record = id === "unknown-routing-key" ? "7.3-11" : id;
  const testCase = PUBLISHER_DOCUMENT_CASES.find(({ requirements }) => requirements.some(({ id }) => id === record));
  assert.ok(testCase);
  let results: Awaited<ReturnType<typeof runFamilyAssertions>>;
  if (roles) {
    const run = await assessFamiliesObserved(target, roles, { rerun: { caseIds: new Set([testCase.caseId]) } });
    const clientExcluded = run.assessment.records.some(
      (row) => row.record.role === "client" && row.state === "not-applicable" && row.basis.code === "role:client"
    );
    assert.equal(clientExcluded, !roles.includes("client"));
    results = run.family.find(({ caseId }) => caseId === testCase.caseId)?.results ?? [];
  } else {
    results = await runFamilyAssertions(testCase, target);
  }
  if (id === "unknown-routing-key") {
    const row = results.find(({ caseId }) => caseId === `${testCase.caseId}@unregistered-clause`);
    assert.equal(row?.outcome, "error");
    assert.ok("unplanned" in row && row.unplanned);
    return { outcome: "suite-error", reason: row.reason };
  }
  const requirement = testCase.requirements.find(({ id }) => id === record);
  assert.ok(requirement);
  return results.find(({ caseId }) => caseId === assertionId(testCase, requirement));
}

for (const line of table.split("\n")) {
  const [id, state, outcome, code] = line.split("\t");
  assert.ok(id && state && outcome && code, line);
  test(`${id} ${state}`, async () => {
    const result = await runCell(id, state);
    assert.equal(result?.outcome, outcome);
    if (code !== "-") {
      assert.equal(result && "reason" in result ? result.reason?.code : undefined, code);
    }
  });
}
