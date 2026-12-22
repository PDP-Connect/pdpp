// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Protected risk: a signed statement that closes a slot it does not name, closes
// one after a failed machine check (unsigned, forged, revoked, wrong scope, wrong
// subject, stale), is scored as a pass, or covers for a required executable
// observation. Keys here are generated in the test; no real key appears anywhere.

import assert from "node:assert/strict";
import { createHash, generateKeyPairSync, sign } from "node:crypto";
import { describe, it } from "node:test";
import type { AttestationContext, AttestedStatement } from "../src/report/attestation.ts";
import {
  attestationLabel,
  ed25519Verifier,
  reviewPayload,
  screenAttestations,
  statementPayload,
  statementSha256,
  subjectSha256,
} from "../src/report/attestation.ts";
import { buildAssessmentPlan, legacyAssertionResults } from "../src/report/plan.ts";
import { buildAssessmentReport } from "../src/report/result.ts";
import type { SubjectPins } from "../src/report/subject.ts";
import { reason as typedReason } from "../src/report/verdict.ts";
import { CORE_RECORDS } from "../src/requirements/records/index.ts";
import { legacyOutcomeName } from "./legacy-outcome-kit.ts";
import { judgeProseReading, proseDigest } from "../src/tests/prose-reading.ts";
import { caseReading, maskedRequesterHost, maskedText, readingPending } from "../src/tests/reading-statement.ts";

const SIGNATURE_WORD = /signature/iu;
const MAX_AGE_WORD = /maxAgeDays/u;
const CLOCK_WORD = /clock/iu;
const hex = (seed: string) => createHash("sha256").update(seed).digest("hex");
const keys = () => generateKeyPairSync("ed25519");
const signer = keys();
const reviewer = keys();
const stranger = keys();
const asBase64 = (key: ReturnType<typeof keys>["publicKey"]) => key.export({ type: "spki", format: "pem" }).toString();

const NOW = new Date("2026-12-01T00:00:00Z");
const SUBJECT: SubjectPins = {
  party: { id: "operator-app" },
  artifactSha256: [hex("image")],
  configSha256: hex("config"),
};
const OTHER_SUBJECT: SubjectPins = { ...SUBJECT, artifactSha256: [hex("other-image")] };

const requirement = (id: string) => {
  const found = CORE_RECORDS.find((record) => record.id === id);
  assert.ok(found, id);
  return found;
};
const STATEMENT_SLOT = requirement("8.17-2"); // evidence method: signed-statement
const EXECUTABLE = requirement("8.L1957a"); // evidence method: exchange
assert.equal(STATEMENT_SLOT.evidenceMethod, "signed-statement");
assert.equal(EXECUTABLE.evidenceMethod, "exchange");

const plan = [
  { caseId: "slot/statement", requirement: STATEMENT_SLOT },
  { caseId: "slot/executable", requirement: EXECUTABLE },
];
const report = buildAssessmentReport({
  subject: { id: "operator-app", version: "1", limits: [] },
  plan,
  results: [
    {
      caseId: "slot/statement",
      outcome: "not-run",
      reason: typedReason.fixture("signed-statement", "Signed statement"),
    },
    {
      caseId: "slot/executable",
      outcome: "not-run",
      reason: typedReason.fixture("introspection-observation", "Introspection observation"),
    },
  ],
});

const context: AttestationContext = {
  now: NOW,
  subject: SUBJECT,
  verifier: ed25519Verifier(
    { "Operator Inc": asBase64(signer.publicKey), Committee: asBase64(reviewer.publicKey) },
    undefined,
    { "Operator Inc": SUBJECT.party.id }
  ),
  revokedStatementSha256: new Set(),
};

type Draft = Omit<AttestedStatement, "signature" | "kind"> & { kind?: "self-signed" };
function draft(overrides: Partial<Draft> = {}): Draft {
  return {
    signer: "Operator Inc",
    requirementIds: [STATEMENT_SLOT.id],
    statement: "We warrant that every enumerated holding path is listed.",
    subjectSha256: subjectSha256(SUBJECT),
    issuedAt: "2026-11-01T00:00:00Z",
    expiresAt: "2027-11-01T00:00:00Z",
    ...overrides,
  };
}
const signWith = (key: ReturnType<typeof keys>["privateKey"], payload: string) =>
  sign(null, Buffer.from(payload), key).toString("base64");

function selfSigned(overrides: Partial<Draft> = {}, key = signer.privateKey): AttestedStatement {
  const body = draft(overrides);
  return { ...body, kind: "self-signed", signature: signWith(key, statementPayload({ ...body, kind: "self-signed" })) };
}

function reviewed(overrides: Partial<Draft> = {}, reviewerKey = reviewer.privateKey): AttestedStatement {
  const body = { ...draft(overrides), kind: "reviewed" as const, reviewer: "Committee" };
  const signature = signWith(signer.privateKey, statementPayload(body));
  const unsigned = { ...body, signature };
  return { ...unsigned, reviewSignature: signWith(reviewerKey, reviewPayload(unsigned)) };
}

const screen = (statements: readonly AttestedStatement[], overrides: Partial<AttestationContext> = {}) =>
  screenAttestations(report, statements, { ...context, ...overrides });

function refusals(statement: AttestedStatement, overrides: Partial<AttestationContext> = {}) {
  const screened = screen([statement], overrides);
  assert.equal(screened.accepted.length, 0, "no slot may close");
  assert.equal(screened.slots.length, 0);
  return screened.refused.flatMap((entry) => entry.refusals.map(({ reason }) => reason));
}

describe("a statement that passes every machine check", () => {
  it("closes only its named slot and is labelled Attested, not reviewed", () => {
    const screened = screen([selfSigned()]);
    assert.deepEqual(
      screened.accepted.map(({ closes }) => closes),
      [[STATEMENT_SLOT.id]]
    );
    assert.deepEqual(screened.slots, [
      { requirementId: STATEMENT_SLOT.id, caseId: "slot/statement", label: "Attested, not reviewed" },
    ]);
    assert.equal(attestationLabel("self-signed"), "Attested, not reviewed");
  });

  it("is labelled Attested — reviewed when an independent committee review verifies", () => {
    const screened = screen([reviewed()]);
    assert.deepEqual(screened.slots, [
      { requirementId: STATEMENT_SLOT.id, caseId: "slot/statement", label: "Attested — reviewed" },
    ]);
  });

  it("keeps the better label when a reviewed and an unreviewed statement name the same slot", () => {
    const screened = screen([selfSigned(), reviewed()]);
    assert.equal(screened.slots.length, 1);
    assert.equal(screened.slots[0]?.label, "Attested — reviewed");
  });

  it("never scores a pass: the observed outcome and the exit code stay as they were", () => {
    const screened = screen([selfSigned()]);
    const closed = screened.report.required.find(({ caseId }) => caseId === "slot/statement");
    assert.equal(legacyOutcomeName(closed?.outcome), "not-verified");
    assert.equal(screened.report.exitCode, report.exitCode);
    assert.equal(screened.report.exitCode, 2);
  });
});

it("asks for a signed reading of prose nobody has read, and lets a recorded reading decide", () => {
  const lines = ["The restored history is checked before opening another access window."];
  const clauses = [{ id: "first", text: "Does the service check restored history before opening another window?" }];
  for (const name of ["durability-statement", "recovery-review-statement"]) {
    const base = { name, core: "Core", lines, clauses };
    const read = { reader: "Independent reader", proseDigest: proseDigest(lines) };
    const stale = { ...read, proseDigest: proseDigest(["Another text."]), findings: { first: "affirmed" as const } };
    for (const pending of [judgeProseReading({ ...base, reading: undefined }), judgeProseReading({ ...base, reading: stale })]) {
      assert.equal(pending.outcome, "not-run", name);
      assert.ok("readings" in pending && pending.readings?.length === 1, name);
    }
    assert.equal(judgeProseReading({ ...base, reading: { ...read, findings: { first: "affirmed" } } }).outcome, "pass", name);
    const adverse = judgeProseReading({ ...base, reading: { ...read, findings: { first: "contradicted" } } });
    assert.equal(adverse.outcome, "fail", name);
  }
});

it("binds owner wording to the exact normalized reading and never scores it as observed", () => {
  const kinds = [
    "owner-temporal-date-bounds", "owner-temporal-outside-content", "owner-temporal-records-leave",
    "owner-temporal-selection-instant", "owner-temporal-selection-since", "owner-temporal-selection-bounded",
    "declaration-text-name-only", "durability-statement", "recovery-review-statement",
  ];
  for (const kind of kinds) {
    const text = (wording: string, requester: string, handle: string) =>
      maskedText(`${requester} ${handle}: ${wording}`, requester, true);
    const pending = readingPending({ kind, text: text("The end is excluded.", "Client A", "0x11111111"), asks: "Is the end excluded?" });
    const changed = readingPending({ kind, text: text("The end is included.", "Client B", "0x22222222"), asks: "Is the end excluded?" });
    const stable = readingPending({ kind, text: text("The end is excluded.", "Client B", "0x22222222"), asks: "Is the end excluded?" });
    const exact = pending.readings?.[0]?.sha256;
    const other = changed.readings?.[0]?.sha256;
    assert.ok(exact && other, kind);
    assert.equal(exact, stable.readings?.[0]?.sha256, kind);
    assert.notEqual(exact, other, kind);
    const assessment = buildAssessmentReport({
      subject: { id: "operator-app", version: "1", limits: [] },
      plan: [{ caseId: "slot/statement", requirement: STATEMENT_SLOT }],
      results: [{ caseId: "slot/statement", ...pending }],
    });
    assert.equal(screenAttestations(assessment, [selfSigned({ readings: [other] })], context).slots.length, 0, kind);
    const matched = screenAttestations(assessment, [selfSigned({ readings: [exact] })], context);
    assert.equal(matched.slots[0]?.label, "Attested, not reviewed", kind);
    assert.equal(matched.report.required.find(({ caseId }) => caseId === "slot/statement")?.outcome, "not-run", kind);
  }
  assert.notEqual(maskedText("Before 2026-01-01T00:00:00Z", undefined, true),
    maskedText("Before 2026-01-02T00:00:00Z", undefined, true));
});

it("reads one page text for an app whose document is served from a new address in every run", () => {
  const page = (id: string) =>
    maskedRequesterHost(maskedText(`${new URL(id).host} wants to read your data. Its identifier is ${id}`, id), id);
  assert.equal(page("https://one.example/client.json"), "{requester-host} wants to read your data. Its identifier is {requester}");
  assert.equal(page("https://one.example/client.json"), page("https://two.example/client.json"));
  assert.equal(maskedRequesterHost("client-a reads your data", "client-a"), "client-a reads your data");
});

it("keeps the words a one-verdict case captured, so a statement about other words leaves its record open", () => {
  const plan = buildAssessmentPlan({ roles: ["authorization-server"] });
  const caseId = "AS-44/D4-owner-discloses-durability-and-cache-limits";
  const waiting = caseReading([{ kind: "durability-statement", text: "History is kept.", asks: "whether it says so" }]);
  const [result] = legacyAssertionResults(plan, [{ caseId, ...waiting } as never]).filter((item) => item.caseId === `${caseId}@7.23-1`);
  assert.ok(result?.outcome === "not-run" && "readings" in result, JSON.stringify(result));
  assert.equal(result.observedPass, true);
  assert.deepEqual(result.readings, waiting.readings);
});

describe("a statement that fails a machine check never closes a slot, and the report says why", () => {
  it("refuses an unsigned statement", () => {
    assert.deepEqual(refusals({ ...selfSigned(), signature: "" }), ["unsigned"]);
  });

  it("refuses a signature made by a different key", () => {
    const forged = selfSigned({}, stranger.privateKey);
    assert.deepEqual(refusals(forged), ["bad-signature"]);
  });

  it("refuses a statement edited after signing", () => {
    const edited = { ...selfSigned(), statement: "We warrant something broader." };
    assert.deepEqual(refusals(edited), ["bad-signature"]);
  });

  it("refuses a signer the trust root does not know", () => {
    const unknown = selfSigned({ signer: "Unknown Inc" });
    assert.deepEqual(refusals(unknown), ["unknown-signer"]);
  });

  it("refuses a revoked statement", () => {
    const statement = selfSigned();
    assert.deepEqual(refusals(statement, { revokedStatementSha256: new Set([statementSha256(statement)]) }), [
      "revoked",
    ]);
  });

  it("refuses a statement widened to more requirements after signing", () => {
    const widened = { ...selfSigned(), requirementIds: [STATEMENT_SLOT.id, EXECUTABLE.id] };
    assert.deepEqual(refusals(widened), ["bad-signature"]);
  });

  it("refuses a statement for requirements no plan item names", () => {
    assert.deepEqual(refusals(selfSigned({ requirementIds: ["NOT-A-REQUIREMENT"] })), ["wrong-scope"]);
  });

  it("refuses a statement signed for a different subject", () => {
    const other = selfSigned({ subjectSha256: subjectSha256(OTHER_SUBJECT) });
    assert.deepEqual(refusals(other), ["wrong-subject"]);
  });

  it("refuses an expired statement", () => {
    assert.deepEqual(refusals(selfSigned({ expiresAt: "2026-11-30T00:00:00Z" })), ["stale"]);
  });

  it("refuses a statement dated in the future", () => {
    assert.deepEqual(refusals(selfSigned({ issuedAt: "2026-12-02T00:00:00Z" })), ["stale"]);
  });

  it("refuses a statement older than the freshness window", () => {
    assert.deepEqual(refusals(selfSigned(), { maxAgeDays: 10 }), ["stale"]);
  });

  it("refuses a statement with malformed dates", () => {
    assert.deepEqual(refusals(selfSigned({ issuedAt: "yesterday" })), ["malformed"]);
  });

  it("attaches only accepted statements to the report, and labels a failed review as not reviewed", () => {
    const screened = screen([{ ...selfSigned(), signature: "" }, selfSigned({ statement: "We warrant it." })]);
    assert.equal(screened.report.signedStatements.length, 1);
    assert.equal(screened.report.signedStatements[0]?.kind, "self-signed");
  });

  it("leaves the slot Not verified and lists the refusal in the screening", () => {
    const screened = screen([{ ...selfSigned(), signature: "" }]);
    assert.equal(
      legacyOutcomeName(screened.report.required.find(({ caseId }) => caseId === "slot/statement")?.outcome),
      "not-verified"
    );
    assert.match(screened.refused[0]?.refusals[0]?.detail ?? "", SIGNATURE_WORD);
  });
});

describe("a statement never covers a required executable observation", () => {
  it("does not close an observed slot even when every check passes", () => {
    const statement = selfSigned({ requirementIds: [EXECUTABLE.id] });
    const screened = screen([statement]);
    assert.equal(screened.slots.length, 0);
    assert.deepEqual(
      screened.refused.flatMap(({ refusals: list }) =>
        list.map(({ reason, requirementId }) => [reason, requirementId])
      ),
      [["executable-observation-required", EXECUTABLE.id]]
    );
    assert.equal(
      legacyOutcomeName(screened.report.required.find(({ caseId }) => caseId === "slot/executable")?.outcome),
      "not-verified"
    );
  });

  it("closes the named statement slot and still refuses the executable one in a mixed statement", () => {
    const statement = selfSigned({ requirementIds: [STATEMENT_SLOT.id, EXECUTABLE.id] });
    const screened = screen([statement]);
    assert.deepEqual(
      screened.slots.map(({ requirementId }) => requirementId),
      [STATEMENT_SLOT.id]
    );
    assert.equal(
      legacyOutcomeName(screened.report.required.find(({ caseId }) => caseId === "slot/executable")?.outcome),
      "not-verified"
    );
  });
});

describe("the committee review is checked as strictly as the statement", () => {
  it("refuses a reviewed statement whose review signature is forged: it closes no slot", () => {
    const screened = screen([reviewed({}, stranger.privateKey)]);
    assert.equal(screened.slots.length, 0);
    assert.equal(screened.accepted.length, 0);
    assert.equal(screened.refused[0]?.refusals[0]?.reason, "bad-signature");
  });

  it("refuses a statement the signer reviewed themselves, and keeps the signed kind unchanged", () => {
    const body = { ...draft(), kind: "reviewed" as const, reviewer: "Operator Inc" };
    const unsigned = { ...body, signature: signWith(signer.privateKey, statementPayload(body)) };
    const statement = { ...unsigned, reviewSignature: signWith(signer.privateKey, reviewPayload(unsigned)) };
    const screened = screen([statement]);
    assert.equal(screened.slots.length, 0);
    assert.equal(screened.report.signedStatements.length, 0);
    assert.equal(screened.refused[0]?.refusals[0]?.reason, "reviewer-not-independent");
  });

  it("refuses a reviewed statement that carries no review signature", () => {
    const { reviewSignature: _omitted, ...bare } = reviewed();
    assert.deepEqual(refusals(bare), ["unsigned"]);
  });

  it("attaches an accepted reviewed statement with its signed kind untouched", () => {
    const statement = reviewed();
    assert.deepEqual(screen([statement]).report.signedStatements, [statement]);
  });

  it("does not let the review rescue a statement that failed its own checks", () => {
    assert.deepEqual(refusals(reviewed({ expiresAt: "2026-11-30T00:00:00Z" })), ["stale"]);
  });

  it("refuses a reviewer who holds the signer's key under a different trust-root name", () => {
    const aliasContext = {
      verifier: ed25519Verifier(
        { "Operator Inc": asBase64(signer.publicKey) },
        { "Review Alias": asBase64(signer.publicKey) },
        { "Operator Inc": SUBJECT.party.id }
      ),
    };
    const body = { ...draft(), kind: "reviewed" as const, reviewer: "Review Alias" };
    const unsigned = { ...body, signature: signWith(signer.privateKey, statementPayload(body)) };
    const statement = { ...unsigned, reviewSignature: signWith(signer.privateKey, reviewPayload(unsigned)) };
    assert.deepEqual(refusals(statement, aliasContext), ["reviewer-not-independent"]);
  });

  it("refuses a reviewer whose trust-root entry names the signer's principal", () => {
    const aliasContext = {
      verifier: ed25519Verifier(
        { "Operator Inc": asBase64(signer.publicKey) },
        { "Review Alias": asBase64(reviewer.publicKey) },
        { "Operator Inc": SUBJECT.party.id, "Review Alias": SUBJECT.party.id }
      ),
    };
    const body = { ...draft(), kind: "reviewed" as const, reviewer: "Review Alias" };
    const unsigned = { ...body, signature: signWith(signer.privateKey, statementPayload(body)) };
    const statement = { ...unsigned, reviewSignature: signWith(reviewer.privateKey, reviewPayload(unsigned)) };
    assert.deepEqual(refusals(statement, aliasContext), ["reviewer-not-independent"]);
  });
});

describe("dates, configuration and enums are checked exactly", () => {
  it("refuses another trusted principal even with the correct subject digest", () => {
    const verifier = ed25519Verifier({ Stranger: asBase64(stranger.publicKey) });
    assert.deepEqual(refusals(selfSigned({ signer: "Stranger" }, stranger.privateKey), { verifier }), [
      "wrong-subject",
    ]);
  });

  it("caps otherwise current statements at the default validity window", () => {
    assert.deepEqual(refusals(selfSigned({ expiresAt: "2027-11-02T00:00:00Z" })), ["stale"]);
  });

  it("refuses an impossible calendar date that Date.parse would roll over", () => {
    assert.deepEqual(refusals(selfSigned({ issuedAt: "2026-02-30T00:00:00Z" })), ["malformed"]);
    assert.deepEqual(refusals(selfSigned({ expiresAt: "2027-13-01T00:00:00Z" })), ["malformed"]);
    assert.deepEqual(refusals(selfSigned({ issuedAt: "2026-11-01T24:00:00Z" })), ["malformed"]);
  });

  it("refuses an expiry that is not after the issue time", () => {
    assert.deepEqual(refusals(selfSigned({ expiresAt: "2026-11-01T00:00:00Z" })), ["malformed"]);
  });

  it("refuses to screen with an invalid evaluator clock", () => {
    assert.throws(() => screen([selfSigned()], { now: new Date(Number.NaN) }), CLOCK_WORD);
  });

  it("refuses to screen with an unusable freshness window", () => {
    for (const maxAgeDays of [Number.NaN, 0, -1, Number.POSITIVE_INFINITY, 100_000]) {
      assert.throws(() => screen([selfSigned()], { maxAgeDays }), MAX_AGE_WORD, String(maxAgeDays));
    }
  });

  it("refuses a statement with a non-string or empty requirement ID", () => {
    for (const ids of [[STATEMENT_SLOT.id, 7], [""], [STATEMENT_SLOT.id, null]]) {
      const statement = selfSigned({ requirementIds: ids as never });
      assert.deepEqual(refusals(statement), ["malformed"]);
    }
  });

  it("refuses an unknown kind instead of showing it as self-signed", () => {
    const body = { ...draft(), kind: "notarised" as never };
    const statement = { ...body, signature: signWith(signer.privateKey, statementPayload(body)) };
    assert.deepEqual(refusals(statement as AttestedStatement), ["malformed"]);
  });
});
