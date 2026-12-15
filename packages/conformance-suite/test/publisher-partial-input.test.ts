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
import { section9ProcedureById } from "../src/report/section9-scenarios.ts";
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

const ingestFindings = async (fault?: string) => {
  const { evaluateRuntimeIngest } = await import("../src/publisher/run.ts");
  return (await evaluateRuntimeIngest(fault as never))["runtime-ingest-conflict"]?.findings ?? {};
};

test("a conforming ingest that answers 201 to a stored write and 204 to a repeat still passes (any 2xx is an accepted write)", async () => {
  assert.deepEqual(await ingestFindings("ingest-accepts-with-201-and-204"), { "4.2-2a": "pass", "4.2-2b": "pass" });
});

test("the ingest probes that cannot decide stop at incomplete, never a pass (checked over repeated random probes)", async () => {
  const { referenceRuntime } = await import("../src/publisher/reference-runtime.ts");
  const { observeIngestConflict, REFERENCE_INGEST_FORM } = await import("../src/publisher/runtime-ingest.ts");
  for (let run = 0; run < 4; run += 1) {
    // The owner's view lists every written key: a conflict cannot be told from a write.
    const lists = await ingestFindings("ingest-owner-view-lists-every-write");
    assert.equal(lists["4.2-2b"], "incomplete");
    assert.equal(lists["4.2-2a"], "pass");
    // A server that answers one call number as a conflict can never pass: that call is inside the equal-retry control.
    const byOrder = await ingestFindings("ingest-answers-by-call-order");
    assert.notEqual(byOrder["4.2-2a"], "pass");
    assert.notEqual(byOrder["4.2-2b"], "pass");
  }
  // A read-back that is not a 200 is no baseline, even when its body holds the data.
  const readBack = await ingestFindings("ingest-read-back-is-404-with-the-data");
  assert.deepEqual(readBack, { "4.2-2a": "incomplete", "4.2-2b": "incomplete" });
  // The differing write is answered 404 while the owner's view gains the key: the write was not decided, so the owner duty is not credited.
  const notFound = await ingestFindings("ingest-answers-404-and-lists-the-key");
  assert.deepEqual(notFound, { "4.2-2a": "fail", "4.2-2b": "incomplete" });
  const running = await referenceRuntime().ingest();
  const { url } = running;
  await running.close();
  const down = await observeIngestConflict(url, REFERENCE_INGEST_FORM);
  assert.deepEqual(
    down.findings.map(({ status }) => status),
    ["incomplete", "incomplete"]
  );
});

test("one observable at a time: each producer-side departure fails the producer duty only", async () => {
  for (const fault of [
    "ingest-reports-conflict-with-a-success-status",
    "ingest-conflict-body-names-no-conflict",
    "ingest-conflict-body-omits-the-key",
    "ingest-overwrites-on-conflict",
  ] as const) {
    assert.deepEqual(await ingestFindings(fault), { "4.2-2a": "fail", "4.2-2b": "pass" }, fault);
  }
});

test("a server that is right only for the old fixed probe fails both duties under the random probe", async () => {
  assert.deepEqual(await ingestFindings("ingest-special-cases-the-fixed-probe"), { "4.2-2a": "fail", "4.2-2b": "fail" });
});

test("the probe uses a different key and data on every run", async () => {
  const { referenceRuntime } = await import("../src/publisher/reference-runtime.ts");
  const { observeIngestConflict, REFERENCE_INGEST_FORM } = await import("../src/publisher/runtime-ingest.ts");
  const keys = new Set<string>();
  for (let run = 0; run < 3; run += 1) {
    const running = await referenceRuntime().ingest();
    try {
      const seen: string[] = [];
      const { exchanges } = await observeIngestConflict(running.url, REFERENCE_INGEST_FORM);
      assert.ok(exchanges.length >= 11);
      for (const exchange of exchanges) {
        const m = /contacts\/(a-[0-9a-f]+)$/u.exec(exchange.path);
        if (m?.[1]) seen.push(m[1]);
      }
      keys.add(seen[0] ?? "none");
    } finally {
      await running.close();
    }
  }
  assert.equal(keys.size, 3);
  assert.ok(!keys.has("none"));
});

test("a supplied ingest form that could not make the check fail is refused before any write is sent", async () => {
  const { referenceRuntime } = await import("../src/publisher/reference-runtime.ts");
  const { observeIngestConflict, ingestFormProblem, REFERENCE_INGEST_FORM } = await import("../src/publisher/runtime-ingest.ts");
  const running = await referenceRuntime().ingest();
  try {
    for (const bad of [
      { ...REFERENCE_INGEST_FORM, conflictStatus: 200 },
      { ...REFERENCE_INGEST_FORM, conflictStatus: 404 },
      { ...REFERENCE_INGEST_FORM, conflictCode: "" },
      { ...REFERENCE_INGEST_FORM, ownerKeyField: " " },
      { ...REFERENCE_INGEST_FORM, readPath: "/ingest/contacts" },
      { ...REFERENCE_INGEST_FORM, writePath: REFERENCE_INGEST_FORM.ownerPath },
      { ...REFERENCE_INGEST_FORM, writePath: REFERENCE_INGEST_FORM.readPath },
      { ...REFERENCE_INGEST_FORM, ownerPath: "/owner/{key}/conflicts" },
      { ...REFERENCE_INGEST_FORM, readPath: "/ingest/{key}/contacts/{key}" },
      // Round 5: a path that leaves the declared origin, or reaches the same route by another spelling.
      { ...REFERENCE_INGEST_FORM, writePath: "//other.example/ingest/contacts" },
      { ...REFERENCE_INGEST_FORM, readPath: "//other.example/ingest/contacts/{key}" },
      { ...REFERENCE_INGEST_FORM, ownerPath: "//other.example/owner/conflicts" },
      { ...REFERENCE_INGEST_FORM, ownerPath: `${REFERENCE_INGEST_FORM.writePath}/` },
      { ...REFERENCE_INGEST_FORM, ownerPath: "/ingest/%63ontacts" },
      { ...REFERENCE_INGEST_FORM, ownerPath: "/ingest/../owner/conflicts" },
      { ...REFERENCE_INGEST_FORM, ownerPath: "/owner/conflicts?view=all" },
      { ...REFERENCE_INGEST_FORM, ownerPath: "/owner/conflicts#top" },
      { ...REFERENCE_INGEST_FORM, readPath: "/ingest/contacts?key={key}" },
      { ...REFERENCE_INGEST_FORM, readPath: "/ingest/contacts/%7Bkey%7D" },
      { ...REFERENCE_INGEST_FORM, readPath: "/ingest/contacts/x{key}" },
      { ...REFERENCE_INGEST_FORM, writePath: "/ingest/%7Bkey%7D" },
      { ...REFERENCE_INGEST_FORM, writePath: "http://other.example/ingest/contacts" },
    ]) {
      assert.ok(ingestFormProblem(bad), JSON.stringify(bad));
      const { findings, exchanges } = await observeIngestConflict(running.url, bad);
      assert.deepEqual(exchanges, []);
      assert.deepEqual(
        findings.map(({ status }) => status),
        ["incomplete", "incomplete"]
      );
    }
    assert.equal(ingestFormProblem(REFERENCE_INGEST_FORM), undefined);
  } finally {
    await running.close();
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

test("the record rules that need no declaration still run over a record the check cannot place", () => {
  const base = conformingDocument("runtime-output");
  const evaluate = (document: unknown) =>
    Object.values(evaluateDocument("runtime-output", encode(JSON.stringify(document)), ROLES))[0]?.findings ?? {};
  // The old code left an unplaced record out of 4.6-2, 4.6-5a and 4.6-1a: a numeric key on an undeclared stream passed all three.
  const numeric = structuredClone(base);
  numeric.records.push({ stream: "ghosts", key: 123, data: {} });
  const found = evaluate(numeric);
  assert.deepEqual([found["4.6-2"], found["4.6-5a"], found["4.6-9a"]], ["fail", "fail", "fail"]);
  // A delete on an undeclared stream, and an unknown op on one, are not skipped either.
  const ghostDelete = structuredClone(base);
  ghostDelete.records.push({ stream: "ghosts", key: "g", op: "delete", data: { id: "g" } });
  assert.equal(evaluate(ghostDelete)["4.6-1a"], "fail");
  const ghostOp = structuredClone(base);
  ghostOp.records.push({ stream: "ghosts", key: "g", op: "purge", data: { id: "g" } });
  assert.equal(evaluate(ghostOp)["4.6-1a"], "fail");
  // A stream declared twice leaves its records unplaced, whichever declaration is read last.
  const twice = structuredClone(base);
  twice.streams.push({ name: "contacts", primary_key: ["id"] });
  assert.equal(evaluate(twice)["4.6-9a"], "fail");
  // A primary_key entry that is a number, or blank, is not a field name: the stream has no usable key.
  for (const entry of [7, " "]) {
    const odd = structuredClone(base);
    odd.streams[0].primary_key = [entry];
    assert.equal(evaluate(odd)["4.6-9a"], "fail", String(entry));
  }
});

test("an empty key fails 4.6-5a even when no key in the document could be changed by normalization", () => {
  const document = {
    formatVersion: 1,
    subject: { id: "s", version: "1" },
    streams: [{ name: "contacts", primary_key: ["id"] }],
    records: [{ stream: "contacts", key: "", data: { id: "" } }],
  };
  const findings = Object.values(evaluateDocument("runtime-output", encode(JSON.stringify(document)), ROLES))[0]?.findings ?? {};
  assert.equal(findings["4.6-5a"], "fail");
});

test("4.7-30h: a verifier that throws on the owner read, or issues nothing to verify, never passes a claim of no owner reads", async () => {
  const { inspectEvidenceProfile } = await import("../src/publisher/evidence-profile.ts");
  const { evidenceProfileReferences } = await import("../src/publisher/procedure-reference.ts");
  const { profile } = evidenceProfileReferences().conforming ?? {};
  assert.ok(profile);
  const ownerType = profile.ownerType as string;
  const types = { ...profile.types, [ownerType]: { ownerReads: false } };
  const throwing = {
    ...profile,
    types,
    verifier: {
      ...profile.verifier,
      verify: (input: { audience: { kind: string } }) => {
        if (input.audience.kind === "owner") {
          throw new Error("verifier unavailable for the owner audience");
        }
        return (profile.verifier.verify as (i: unknown) => unknown)(input);
      },
    },
  } as unknown as typeof profile;
  const decided = async (candidate: typeof profile) =>
    (await inspectEvidenceProfile(candidate)).findings.find(({ rule }) => rule === "4.7-30h")?.status;
  // The old code read a throw as "does not verify" and so passed the claim of no owner reads.
  assert.equal(await decided(throwing), "incomplete");
  // The same throw under a claim of owner reads fails nothing it cannot see either: it is still not a decision.
  const claimsYes = { ...throwing, types: { ...profile.types, [ownerType]: { ownerReads: true } } } as typeof profile;
  assert.equal(await decided(claimsYes), "incomplete");
});

test("6.8-9 asks at the registered bound, not only at the cap, and varies its probe from run to run", async () => {
  const { inspectProcessingProfile } = await import("../src/publisher/processing-profile.ts");
  const { processingProfileReferences } = await import("../src/publisher/procedure-reference.ts");
  const { profile } = processingProfileReferences().conforming ?? {};
  assert.ok(profile);
  // A registration of 60 s with a verifier that refuses only after one hour: the old probe asked only past the cap and passed it.
  const raw = processingProfileReferences()["verifier-ignores-the-registered-bound"]?.profile;
  assert.ok(raw);
  const loose = {
    registration: { ...raw.registration, cessationMs: 60_000 },
    verifier: {
      ...raw.verifier,
      verify: (credential: string, key: string, binding: ProcessingBinding, at: number) => {
        const claims = JSON.parse(Buffer.from(credential.split(".")[0] ?? "", "base64url").toString());
        return at >= claims.issuedAt + 3_600_000 ? Promise.resolve(null) : raw.verifier.verify(credential, key, binding, at);
      },
    },
  };
  assert.equal((await inspectProcessingProfile(loose)).findings.find(({ rule }) => rule === "6.8-9")?.status, "fail");
  const seen = new Set<number>();
  const recording = {
    ...profile,
    verifier: {
      ...profile.verifier,
      verify: (credential: string, key: string, binding: ProcessingBinding, at: number) => {
        seen.add(JSON.parse(Buffer.from(credential.split(".")[0] ?? "", "base64url").toString()).issuedAt);
        return profile.verifier.verify(credential, key, binding, at);
      },
    },
  };
  for (let run = 0; run < 3; run += 1) {
    await inspectProcessingProfile(recording);
  }
  assert.equal(seen.size, 3);
});

test("a scope with no passing row is never a pass: every verdict failed, or every verdict outside the vocabulary", () => {
  for (const verdict of ["fail", "PASS", "not-run"]) {
    const document = conformingDocument("report-full");
    for (const scenario of document.section9Scenarios) {
      for (const assertion of scenario.assertions) {
        if (!assertion.id.startsWith("O")) {
          assertion.verdict = verdict;
        }
      }
    }
    const verdicts = verdictsOf("report-full", document);
    assert.notEqual(verdicts["HD-report-2"], "pass", verdict);
    assert.notEqual(verdicts["IR-report-2"], "pass", verdict);
  }
});

/** The detail the suite writes for a procedure whose profile inventory is empty (`procedureAssertions`). */
const detailFor = (source: string) =>
  `The adapter declares an empty profile inventory (${source}). ${section9ProcedureById("O9a.supported-profile")?.steps}`;

test("a procedure marked not-applicable needs the suite's own condition, a source and a detail: free text decides nothing", () => {
  const withClaim = (claim: Record<string, unknown>) => {
    const document = conformingDocument("report-full");
    for (const scenario of document.section9Scenarios) {
      for (const assertion of scenario.assertions) {
        if (assertion.id === "O9a.supported-profile") {
          Object.assign(assertion, {
            verdict: "not-applicable",
            evidenceByRole: [{ role: "client", outcome: "not-applicable" }],
            ...claim,
          });
        }
      }
    }
    return verdictsOf("report-full", document);
  };
  const conforming = verdictsOf("report-full", conformingDocument("report-full"));
  assert.equal(conforming["HD-test-2"], "pass");
  // The control: the suite's own condition, a source and a detail are accepted.
  assert.equal(
    withClaim({
      applicableWhen: "The deployment supports a registered training profile.",
      sourcedAbsence: { source: "adapter declaration" },
      detail: detailFor("adapter declaration"),
    })["HD-test-2"],
    "pass"
  );
  for (const claim of [
    { applicableWhen: "whatever the report says", sourcedAbsence: { source: "me" }, detail: "none" },
    { applicableWhen: "The deployment supports a registered training profile.", sourcedAbsence: { sourceSha256: "ab".repeat(32) } },
    { applicableWhen: "The deployment supports a registered training profile." },
    // Round 5: the detail is the suite's own step text with the source named in it, not any non-blank text.
    {
      applicableWhen: "The deployment supports a registered training profile.",
      sourcedAbsence: { source: "adapter declaration" },
      detail: "The fixture declares no registered training profile.",
    },
    {
      applicableWhen: "The deployment supports a registered training profile.",
      sourcedAbsence: { source: "adapter declaration" },
      detail: detailFor("another source"),
    },
  ]) {
    assert.notEqual(withClaim(claim)["HD-test-2"], "pass", JSON.stringify(claim));
  }
});

test("a not-applicable claim is held to the suite's tables as a pass is: the assertion must be defined, bind a claimed role and take evidence for it", () => {
  const withClaim = (claim: Record<string, unknown>, id = "O9a.supported-profile") => {
    const document = conformingDocument("report-full");
    for (const scenario of document.section9Scenarios) {
      for (const assertion of scenario.assertions) {
        if (assertion.id === "O9a.supported-profile") {
          Object.assign(assertion, {
            id,
            verdict: "not-applicable",
            applicableWhen: "The deployment supports a registered training profile.",
            sourcedAbsence: { source: "adapter declaration" },
            detail: detailFor("adapter declaration"),
            evidenceByRole: [{ role: "client", outcome: "not-applicable" }],
            ...claim,
          });
        }
      }
    }
    return verdictsOf("report-full", document);
  };
  assert.equal(withClaim({})["HD-test-2"], "pass");
  // The procedure binds the client; evidence for the authorization server alone covers no role it binds.
  assert.notEqual(withClaim({ evidenceByRole: [{ role: "authorization-server", outcome: "not-applicable" }] })["HD-test-2"], "pass");
  // The same, with evidence for the role it binds and one it does not.
  assert.notEqual(
    withClaim({
      evidenceByRole: [
        { role: "client", outcome: "not-applicable" },
        { role: "authorization-server", outcome: "not-applicable" },
      ],
    })["HD-test-2"],
    "pass"
  );
  // An id the suite does not define is never credited, whatever the row says.
  assert.notEqual(withClaim({}, "O9a.invented-procedure")["HD-test-2"], "pass");
});

test("a report that claims fewer roles than its rows bind reads a pass for those rows as out of role, never as a pass", () => {
  const document = conformingDocument("report-full");
  // The report claims only the authorization server; every client row's evidence names a role the report does not claim.
  document.target.roles = ["authorization-server"];
  const verdicts = verdictsOf("report-full", document);
  assert.notEqual(verdicts["HD-report-2"], "pass");
  assert.notEqual(verdicts["IR-report-2"], "pass");
});
