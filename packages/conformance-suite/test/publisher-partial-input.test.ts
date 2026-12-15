// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// A document a publisher supplies badly, or only in part, is an input problem and never a suite error: it reads as
// incomplete and says so. A rule the part that was supplied already breaks is still a failure. A claim that a rule
// does not apply is never decided from the file that makes the claim. (The 12-12 attempt at this role read a partly
// supplied clause as a suite error; a review found that.)

import assert from "node:assert/strict";
import { test } from "node:test";
import type { ProcessingBinding } from "../src/harness/processing-lifecycle.ts";
import { evaluateDocument } from "../src/publisher/run.ts";
import { referenceTargets } from "../src/publisher/reference.ts";

const encode = (text: string) => new TextEncoder().encode(text);
const ROLES = ["client", "authorization-server"] as const;
const statusOf = (target: string, bytes: Uint8Array) =>
  Object.values(evaluateDocument(target, bytes, ROLES)).map(({ status }) => status);

const UNREADABLE: readonly (readonly [string, string])[] = [
  ["truncated JSON", '{"streams":[{"name":"a"'],
  ["not JSON", "hello"],
  ["empty file", ""],
  ["a JSON array", "[]"],
];

test("an unreadable document of every kind reads incomplete and never throws", () => {
  for (const target of ["runtime-output", "registry-entry", "report-full", "report-shareable", "profile-7.8-2"]) {
    for (const [label, text] of UNREADABLE) {
      const result = evaluateDocument(target, encode(text), ROLES);
      for (const [check, { status, findings, reasonCode }] of Object.entries(result)) {
        assert.equal(status, "incomplete", `${target} ${check} ${label}`);
        assert.deepEqual(findings, {}, `${target} ${check} ${label}`);
        assert.match(reasonCode ?? "", /document-unreadable$/u, `${target} ${check} ${label}`);
      }
    }
  }
});

test("a published assessment is not read: it reads incomplete and never throws", () => {
  const assessment = encode(JSON.stringify({ version: 3, records: [], required: [] }));
  for (const target of ["report-full", "report-shareable"]) {
    for (const [check, { status, findings }] of Object.entries(evaluateDocument(target, assessment, ROLES))) {
      assert.equal(status, "incomplete", `${target} ${check}`);
      assert.deepEqual(findings, {}, `${target} ${check}`);
    }
  }
});

test("an empty object decides nothing", () => {
  for (const target of ["runtime-output", "registry-entry", "profile-7.8-2"]) {
    for (const status of statusOf(target, encode("{}"))) {
      assert.equal(status, "incomplete", target);
    }
  }
});

test("a runtime output that holds only some records decides only the rules those records can break", () => {
  const upsertOnly = encode(
    JSON.stringify({
      streams: [{ name: "a", primary_key: ["id"] }],
      records: [{ stream: "a", op: "upsert", key: ["x"], data: { id: "x" } }],
    })
  );
  const [result] = Object.values(evaluateDocument("runtime-output", upsertOnly, ROLES));
  assert.equal(result?.status, "incomplete");
  // No delete in the document: 4.6-1a is not decided, not passed.
  assert.equal(result?.findings["4.6-1a"], "incomplete");
  assert.equal(result?.findings["4.6-2"], "pass");
});

test("a rule the supplied part already breaks fails even though the rest is missing", () => {
  const brokenDelete = encode(
    JSON.stringify({
      streams: [{ name: "a", primary_key: ["id"] }],
      records: [{ stream: "a", op: "delete", key: ["x"], data: {} }],
    })
  );
  const [result] = Object.values(evaluateDocument("runtime-output", brokenDelete, ROLES));
  assert.equal(result?.status, "fail");
  assert.equal(result?.findings["4.6-1a"], "fail");
  assert.equal(result?.findings["4.6-5a"], "incomplete");
});

test("a claim of not applicable is never decided from the file that makes it", () => {
  const entry = encode(JSON.stringify({ applicability: "not-applicable" }));
  const [result] = Object.values(evaluateDocument("registry-entry", entry, ROLES));
  assert.equal(result?.status, "incomplete");
  const conforming = referenceTargets()["profile-7.8-2"]?.conforming;
  assert.ok(conforming);
  const claim = { ...JSON.parse(new TextDecoder().decode(conforming.bytes)), applicability: "not-applicable" };
  for (const status of statusOf("profile-7.8-2", encode(JSON.stringify(claim)))) {
    assert.equal(status, "incomplete");
  }
});

test("a profile observation file with a part removed credits no finding as a pass", () => {
  const conforming = referenceTargets()["profile-7.8-2"]?.conforming;
  assert.ok(conforming);
  const whole = JSON.parse(new TextDecoder().decode(conforming.bytes));
  // The whole file credits its findings; each cut file credits none, and reads incomplete.
  const wholeResult = Object.values(evaluateDocument("profile-7.8-2", conforming.bytes, ROLES))[0];
  assert.ok(Object.values(wholeResult?.findings ?? {}).includes("pass"));
  for (const part of ["evidence", "profile"]) {
    const cut = { ...whole };
    delete cut[part];
    const [result] = Object.values(evaluateDocument("profile-7.8-2", encode(JSON.stringify(cut)), ROLES));
    assert.equal(result?.status, "incomplete", part);
    assert.ok(!Object.values(result?.findings ?? {}).includes("pass"), part);
  }
});

test("KNOWN GAP: a file with no subject still credits its findings, and reads incomplete at file level", () => {
  // The observation check does not bind the file to the subject it names, so per-finding passes survive the removal
  // of the subject. The file-level status stays incomplete (the check caps a synthetic file), so no record bucket
  // depends on it; a deployment-provenance file needs the binding first. docs/publisher-reference-targets.md lists it.
  const conforming = referenceTargets()["profile-7.8-2"]?.conforming;
  assert.ok(conforming);
  const cut = JSON.parse(new TextDecoder().decode(conforming.bytes));
  delete cut.subject;
  const [result] = Object.values(evaluateDocument("profile-7.8-2", encode(JSON.stringify(cut)), ROLES));
  assert.equal(result?.status, "incomplete");
  assert.ok(Object.values(result?.findings ?? {}).includes("pass"));
});

// ------------------------------------------------------------------ omission is not evidence (round 2)

const decode = (bytes: Uint8Array) => JSON.parse(new TextDecoder().decode(bytes));
function conformingDocument(target: string) {
  const conforming = referenceTargets()[target]?.conforming;
  assert.ok(conforming);
  return decode(conforming.bytes);
}
const verdictsOf = (target: string, document: unknown) =>
  evaluateDocument(target, encode(JSON.stringify(document)), ROLES)["report-verdicts"]?.findings ?? {};

test("a report pass that lists no role evidence, or no case result, fails; it is not counted as all tested", () => {
  const base = conformingDocument("report-full");
  const row = base.section9Scenarios.flatMap((s: { assertions: unknown[] }) => s.assertions).find(
    (a: { verdict: string; id: string }) => a.verdict === "pass" && !a.id.startsWith("CL-31/O")
  );
  assert.ok(row);
  assert.equal(verdictsOf("report-full", base)["HD-report-2"], "pass");
  const noEvidence = structuredClone(base);
  for (const scenario of noEvidence.section9Scenarios) {
    for (const assertion of scenario.assertions) {
      if (assertion.id === row.id) {
        assertion.evidenceByRole = [];
      }
    }
  }
  assert.equal(verdictsOf("report-full", noEvidence)["HD-report-2"], "fail");
  const noCase = structuredClone(base);
  noCase.clauseCases = noCase.clauseCases.filter((c: { caseId: string }) => c.caseId !== row.id);
  for (const requirement of noCase.requirements) {
    requirement.cases = requirement.cases.filter((c: { caseId: string }) => c.caseId !== row.id);
  }
  assert.equal(verdictsOf("report-full", noCase)["HD-report-2"], "fail");
});

test("not-applicable needs evidence rows with a source and an observation, not just any condition text", () => {
  const base = conformingDocument("report-full");
  const o9 = (document: typeof base) =>
    [...document.clauseCases, ...document.requirements.flatMap((r: { cases: unknown[] }) => r.cases)].filter(
      (c: { caseId: string }) => c.caseId === "CL-31/O9-non-identifiability-confers-no-disclosure"
    );
  assert.equal(verdictsOf("report-full", base)["HD-test-2"], "pass");
  for (const evidence of [[], [{ source: "adapter declaration" }], [{ source: "", observation: "x" }]]) {
    const cut = structuredClone(base);
    for (const row of o9(cut)) {
      row.applicability.evidence = evidence;
    }
    assert.equal(verdictsOf("report-full", cut)["HD-test-2"], "fail", JSON.stringify(evidence));
  }
  const blankCondition = structuredClone(base);
  for (const row of o9(blankCondition)) {
    row.applicability.condition.condition = "  ";
  }
  assert.equal(verdictsOf("report-full", blankCondition)["HD-test-2"], "fail");
});

test("weak values no longer pass: unordered clock times, an empty failure domain, a blank backup store", () => {
  const base = conformingDocument("report-full");
  const deployments = (document: typeof base) =>
    document.section9Scenarios
      .flatMap((s: { assertions: { observation?: { deployment?: Record<string, unknown> } }[] }) => s.assertions)
      .flatMap((a: { observation?: { deployment?: Record<string, unknown> } }) => (a.observation?.deployment ? [a.observation.deployment] : []));
  const mutate = (change: (deployment: Record<string, any>) => void) => {
    const document = structuredClone(base);
    for (const deployment of deployments(document)) {
      change(deployment);
    }
    return verdictsOf("report-full", document);
  };
  assert.equal(mutate((d) => (d.testClock = { ...d.testClock, receivedAt: "2026-12-02T00:00:00Z" }))["C2-3"], "fail");
  assert.equal(mutate((d) => (d.failureDomains = [""]))["HD-report-3"], "fail");
  assert.equal(mutate((d) => (d.backups = { ...d.backups, stores: [""] }))["C8-5"], "fail");
});

test("a runtime record on an undeclared stream or with an unknown op fails and is never dropped", () => {
  const base = conformingDocument("runtime-output");
  const evaluate = (document: unknown) =>
    Object.values(evaluateDocument("runtime-output", encode(JSON.stringify(document)), ROLES))[0]?.findings ?? {};
  assert.equal(evaluate(base)["4.6-9a"], "pass");
  const ghost = structuredClone(base);
  ghost.records.push({ stream: "ghosts", key: "g", data: { id: "g" } });
  assert.equal(evaluate(ghost)["4.6-9a"], "fail");
  const emptyKey = structuredClone(base);
  emptyKey.streams = emptyKey.streams.map((s: { name: string; primary_key: string[] }) => ({ ...s, primary_key: [] }));
  assert.equal(evaluate(emptyKey)["4.6-9a"], "fail");
  const odd = structuredClone(base);
  odd.records.push({ stream: "contacts", key: "x", op: "purge", data: { id: "x" } });
  assert.equal(evaluate(odd)["4.6-1a"], "fail");
});

// ------------------------------------------------------------------ the ingest decides from exchanges it made

test("the ingest check reads real exchanges: a dirty baseline or an unreachable server is incomplete, never a pass", async () => {
  const { evaluateRuntimeIngest } = await import("../src/publisher/run.ts");
  const { referenceRuntime } = await import("../src/publisher/reference-runtime.ts");
  const { observeIngestConflict, REFERENCE_INGEST_FORM } = await import("../src/publisher/runtime-ingest.ts");
  const dirty = await evaluateRuntimeIngest("ingest-owner-view-dirty-at-baseline");
  assert.equal(dirty["runtime-ingest-conflict"]?.findings["4.2-2b"], "incomplete");
  assert.equal(dirty["runtime-ingest-conflict"]?.findings["4.2-2a"], "pass");
  const running = await referenceRuntime().ingest();
  const { url } = running;
  await running.close();
  const down = await observeIngestConflict(url, REFERENCE_INGEST_FORM);
  assert.deepEqual(
    down.findings.map(({ status }) => status),
    ["incomplete", "incomplete"]
  );
});

test("one observable at a time: a conflict body with a success status, and a conflict status with an empty body, both fail the producer duty only", async () => {
  const { evaluateRuntimeIngest } = await import("../src/publisher/run.ts");
  for (const fault of ["ingest-reports-conflict-with-a-success-status", "ingest-conflict-body-names-no-conflict"] as const) {
    const { findings } = (await evaluateRuntimeIngest(fault))["runtime-ingest-conflict"] ?? { findings: {} };
    assert.deepEqual(findings, { "4.2-2a": "fail", "4.2-2b": "pass" }, fault);
  }
});

test("a processing verifier that refuses a long credential at issuance leaves cessation unobserved", async () => {
  const { inspectProcessingProfile } = await import("../src/publisher/processing-profile.ts");
  const { processingProfileReferences } = await import("../src/publisher/procedure-reference.ts");
  const { profile } = processingProfileReferences().conforming ?? {};
  assert.ok(profile);
  const refusing = {
    ...profile,
    verifier: {
      ...profile.verifier,
      verify: (credential: string, key: string, binding: ProcessingBinding, at: number) => {
        const claims = JSON.parse(Buffer.from(credential.split(".")[0] ?? "", "base64url").toString());
        return claims.expiresAt - claims.issuedAt > 3_600_000 ? Promise.resolve(null) : profile.verifier.verify(credential, key, binding, at);
      },
    },
  };
  const { findings } = await inspectProcessingProfile(refusing);
  assert.equal(findings.find(({ rule }) => rule === "6.8-9")?.status, "incomplete");
});
