// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import type { DecodedAnswer, ProbeControl } from "../src/harness/answer-attribution.ts";
import type { BlockingViolation } from "../src/report/result.ts";
import { reason, verdictOf } from "../src/report/verdict.ts";
import { requirementRecord } from "../src/requirements/records/index.ts";
import { missingVerbatimCitations } from "../src/requirements/spec-scan.ts";

const answers = () => import("../src/harness/answer-attribution.ts");
const accepted = { kind: "accepted", status: 200 } as const;
const earlyRefusal = { kind: "refused-public", status: 400, code: "invalid_authorization_details", form: "required" } as const;
const reviewRefusal = { kind: "refused-in-review", status: 403, code: "access_denied", form: "required" } as const;
const direct = { kind: "direct" } as const;
const valid = { kind: "valid" } as const;
const publicRequest = { requestClass: "authorization-request", stage: "public", sent: valid, translation: direct } as const;
const owner = { kind: "owner-dependent", when: "owner-dependent" } as const;
const refusalRecord = "8.L2414a";
const controlFailure: BlockingViolation = {
  recordId: "AS-1",
  detail: "The synthetic valid control was refused.",
  evidence: [{ source: "fixture", observation: "The valid request got a refusal." }],
};

function probe(control: "accepted" | "non-decision" | "refused") {
  const observedControl: ProbeControl = control === "refused" ? { kind: control, violation: controlFailure } : { kind: control };
  return {
    ...publicRequest,
    sent: {
      kind: "invalid" as const,
      recordId: refusalRecord,
      control: observedControl,
    },
  };
}
const emptyContract = { accepts: () => false, refusal: () => undefined, authorizationResponseRequired: true } as const;

test("A1: accepted after verified translation contributes a Pass to the acceptance duty", async () => {
  const { attributeAnswer } = await answers();
  const out = attributeAnswer({ ...publicRequest, translation: { kind: "verified" }, answer: accepted });
  assert.ok("proceed" in out);
  assert.equal(out.pass?.recordId, "AS-1");
});

test("A2: a decided public refusal of a known-valid request fails the exact duty and blocks dependents", async () => {
  const { attributeAnswer } = await answers();
  const out = attributeAnswer({ ...publicRequest, answer: earlyRefusal });
  assert.ok("fail" in out);
  assert.equal(out.fail.recordId, "AS-1");
  assert.equal(out.dependent?.reason.code, "blocked-by:AS-1");
  assert.match(out.fail.evidence[1]?.observation ?? "", /HTTP 400 invalid_authorization_details/u);
});

test("A3: refusal after a proved recovery approval fails that issuance duty, not all owner review", async () => {
  const { attributeAnswer } = await answers();
  const out = attributeAnswer({
    ...publicRequest, requestClass: "lifecycle-recovery", stage: "after-approval", answer: reviewRefusal,
  });
  assert.ok("fail" in out);
  assert.equal(out.fail.recordId, "7-1808-0");
  assert.equal(out.dependent?.reason.code, "blocked-by:7-1808-0");
});

test("A4: a known missing authorization response fails the acceptance duty; an unknown redirect does not", async () => {
  const { attributeAnswer, decodeAnswer } = await answers();
  for (const answer of [
    decodeAnswer({ status: 204 }, emptyContract),
    decodeAnswer({ status: 302, hasLocation: false }, emptyContract),
    decodeAnswer({ status: 200, body: { unrelated: true } }, emptyContract),
  ]) {
    assert.equal(answer.kind, "malformed");
    const out = attributeAnswer({ ...publicRequest, answer });
    assert.ok("fail" in out);
    assert.equal(out.fail.recordId, "AS-1");
    assert.equal(out.dependent?.reason.code, "blocked-by:AS-1");
  }
  assert.equal(decodeAnswer({ status: 302 }, emptyContract).kind, "non-decision");
});

test("A5: a refusal with an unregistered or non-acceptance stage is a suite Error", async () => {
  const { attributeAnswer } = await answers();
  for (const options of [
    { stage: "after-approval" as const, requestClass: "authorization-request" as const },
    { stage: "authenticated" as const, requestClass: "owner-review" as const },
  ]) {
    const out = attributeAnswer({ ...publicRequest, ...options, answer: earlyRefusal });
    assert.ok("outcome" in out);
    assert.equal(out.outcome, "error");
    assert.equal(out.reason.code, "suite-error");
  }
  const premature = attributeAnswer({ ...publicRequest, answer: reviewRefusal });
  assert.ok("outcome" in premature);
  assert.equal(premature.reason.code, "suite-error");
});

test("B1: permitted protected-review refusals name the corresponding fixture and are not Fail", async () => {
  const { attributeAnswer } = await answers();
  for (const [when, expected] of [
    ["owner-dependent", "fixture:owner-eligible-state"],
    ["local-policy", "fixture:admitted-test-client"],
  ] as const) {
    const out = attributeAnswer({
      ...publicRequest, stage: "authenticated", sent: { kind: "owner-dependent", when }, answer: reviewRefusal,
    });
    assert.ok("outcome" in out);
    assert.equal(out.outcome, "not-run");
    assert.equal(out.reason.code, expected);
    const withoutForm = attributeAnswer({
      ...publicRequest, stage: "authenticated", sent: { kind: "owner-dependent", when },
      answer: { ...reviewRefusal, form: "unverified" },
    });
    assert.ok("outcome" in withoutForm);
    assert.equal(withoutForm.reason.code, "suite-error");
  }
});

test("B2: public invalid_authorization_details on otherwise-valid owner eligibility fails only AS-2c", async () => {
  const { attributeAnswer } = await answers();
  const out = attributeAnswer({ ...publicRequest, sent: owner, answer: earlyRefusal });
  assert.ok("fail" in out);
  assert.equal(out.fail.recordId, "AS-2c");
  assert.equal(out.dependent?.reason.code, "blocked-by:AS-2c");
});

test("B3: owner-dependent success proceeds without an asserted acceptance duty", async () => {
  const { attributeAnswer } = await answers();
  assert.deepEqual(attributeAnswer({ ...publicRequest, sent: owner, answer: accepted }), { proceed: true });
});

test("C1: transient transport remains Inconclusive; a stable non-decision keeps its named input", async () => {
  const { attributeAnswer, decodeAnswer } = await answers();
  for (const status of [0, 408, 429, 503]) {
    const answer = decodeAnswer({ status }, emptyContract);
    const out = attributeAnswer({ ...publicRequest, answer });
    assert.ok("outcome" in out);
    assert.equal(out.outcome, "inconclusive");
    assert.equal(out.reason.code, "rerun");
    assert.ok("evidence" in out && out.evidence?.length === 2);
  }
  for (const [status, code] of [
    [302, "input:decision:authorization-request:public"],
    [307, "input:decision:authorization-request:public"],
    [500, "input:decision:authorization-request:public"],
    [501, "input:capability:authorization-request:public"],
    [505, "input:supported-http-version"],
  ] as const) {
    const answer = decodeAnswer({ status }, emptyContract);
    const out = attributeAnswer({ ...publicRequest, answer });
    assert.ok("outcome" in out);
    assert.equal(out.outcome, "not-run");
    assert.equal(out.reason.code, code);
    assert.ok("evidence" in out && out.evidence?.length === 2);
  }
  const temporary = decodeAnswer({
    status: 302, hasLocation: true, authorization: { kind: "terminal-error", code: "temporarily_unavailable" },
  }, emptyContract);
  assert.equal(temporary.kind, "non-decision");
  const retried = attributeAnswer({ ...publicRequest, answer: temporary });
  assert.ok("outcome" in retried);
  assert.equal(retried.reason.code, "rerun");
});

test("P1: a proven, directly sent invalid probe that was accepted violates the refusal duty", async () => {
  const { attributeAnswer } = await answers();
  const out = attributeAnswer({ ...probe("accepted"), answer: accepted });
  assert.ok("fail" in out);
  assert.equal(out.fail.recordId, refusalRecord);
  assert.equal(out.dependent, undefined);
});

test("P2: the required refusal plus an accepted valid control passes the probe duty", async () => {
  const { attributeAnswer } = await answers();
  const out = attributeAnswer({ ...probe("accepted"), answer: earlyRefusal });
  assert.ok("proceed" in out);
  assert.equal(out.pass?.recordId, refusalRecord);
});

test("P3: a decoded wrong refusal after an accepted control violates the probe duty", async () => {
  const { attributeAnswer } = await answers();
  const out = attributeAnswer({ ...probe("accepted"), answer: { ...earlyRefusal, form: "wrong" } });
  assert.ok("fail" in out);
  assert.equal(out.fail.recordId, refusalRecord);
});

test("P4: a refused valid control blocks the invalid probe instead of assigning it another Fail", async () => {
  const { attributeAnswer } = await answers();
  const out = attributeAnswer({ ...probe("refused"), answer: earlyRefusal });
  assert.ok("outcome" in out);
  assert.equal(out.outcome, "not-run");
  assert.equal(out.reason.code, "blocked-by:AS-1");
  assert.ok("violation" in out && out.violation === controlFailure);
});

test("P5: an undecided valid control blocks a probe, with a rerun only on transient evidence", async () => {
  const { attributeAnswer } = await answers();
  const planned = probe("non-decision");
  const missing = attributeAnswer({ ...planned, answer: earlyRefusal });
  assert.ok("outcome" in missing);
  assert.equal(missing.outcome, "not-run");
  assert.equal(missing.reason.code, `fixture:valid-control:${refusalRecord}`);
  const transient = attributeAnswer({
    ...planned,
    sent: { ...planned.sent, control: { kind: "non-decision", status: 503 } },
    answer: earlyRefusal,
  });
  assert.ok("outcome" in transient);
  assert.equal(transient.outcome, "inconclusive");
  assert.equal(transient.reason.code, "rerun");
});

test("X1: structural translation mismatch is adapter Error and never quotes request values or target prose", async () => {
  const { attributeAnswer, compareSentParameters } = await answers();
  assert.deepEqual(compareSentParameters("authorization.review", { value: { a: 1, b: 2 } }, { value: { b: 2, a: 1 } }), { kind: "verified" });
  const translation = compareSentParameters(
    "authorization.review", { client_display: { name: "private asked value" } }, { client_display: "private sent value" }
  );
  for (const answer of [earlyRefusal, accepted, { kind: "non-decision", status: 429 }] as const) {
    const out = attributeAnswer({ ...publicRequest, translation, answer });
    assert.ok("outcome" in out);
    assert.equal(out.reason.code, "adapter-error");
    assert.match(out.reason.text, /client_display as a string; the suite asked for an object/u);
    assert.doesNotMatch(out.reason.text, /private asked value|private sent value/u);
  }
});

test("X2: a translated request with no reported parameters must not blame the product for refusal or malformation", async () => {
  const { attributeAnswer, compareSentParameters } = await answers();
  const translation = compareSentParameters("authorization.review", {});
  const malformed: DecodedAnswer = { kind: "malformed", status: 204 };
  for (const answer of [earlyRefusal, malformed]) {
    const out = attributeAnswer({ ...publicRequest, translation, answer });
    assert.ok("outcome" in out);
    assert.equal(out.reason.code, "adapter-error");
    assert.match(out.reason.text, /PlayedEntry\.sentParameters/u);
  }
});

test("X3: accepted unreported translation proceeds but has no acceptance contribution", async () => {
  const { attributeAnswer } = await answers();
  assert.deepEqual(attributeAnswer({
    ...publicRequest, translation: { kind: "unreported", member: "authorization.review" }, answer: accepted,
  }), { proceed: true });
});

test("S1: a request failing the suite's own grammar is a suite Error, not a product judgement", async () => {
  const { attributeAnswer } = await answers();
  const out = attributeAnswer({ ...publicRequest, sent: { kind: "valid", grammarFinding: "selection-schema" }, answer: earlyRefusal });
  assert.ok("outcome" in out);
  assert.equal(out.reason.code, "suite-error");
  assert.match(out.reason.text, /selection-schema/u);
});

test("K1: a known setup control refusal is Not run and names just the control and safe status", async () => {
  const { attributeAnswer } = await answers();
  const out = attributeAnswer({ control: "blobFixture", answer: { ...earlyRefusal, code: "private_PRODUCT_PROSE" } });
  assert.ok("outcome" in out);
  assert.equal(out.reason.code, "control:blobFixture");
  assert.equal(verdictOf(out.reason.code), "not-run");
  assert.match(out.reason.text, /HTTP 400/u);
  assert.doesNotMatch(out.reason.text, /private_PRODUCT_PROSE/u);
});

test("K2: a setup control with no deciding answer is Inconclusive", async () => {
  const { attributeAnswer } = await answers();
  const out = attributeAnswer({ control: "blobFixture", answer: { kind: "non-decision", status: 503 } });
  assert.ok("outcome" in out);
  assert.equal(out.reason.code, "rerun");
  assert.equal(out.outcome, "inconclusive");
});

test("Each acceptance duty and permitted refusal cites binding text in its own locked Core line", async () => {
  const { ACCEPTANCE_DUTIES, dutyFor } = await import("../src/requirements/acceptance-duties.ts");
  const core = readFileSync(new URL("../spec/spec-core.md", import.meta.url), "utf-8").split("\n");
  const unique = new Set<string>();
  const normativeWords = /\b(?:MUST|REQUIRED|Accepts|returns|issues)\b/u;
  for (const duty of ACCEPTANCE_DUTIES) {
    const key = `${duty.requestClass}/${duty.stage}`;
    assert.ok(!unique.has(key), key);
    unique.add(key);
    for (const permitted of duty.mayRefuse ?? []) {
      const line = core[permitted.citation.coreLine - 1];
      assert.ok(line, key);
      assert.deepEqual(missingVerbatimCitations(line, permitted.citation.condition), [], key);
    }
    if (duty.mustAccept) {
      const record = requirementRecord(duty.mustAccept.recordId);
      const line = core[record.coreLine - 1];
      assert.ok(line, record.id);
      assert.deepEqual(missingVerbatimCitations(line.replaceAll("**", ""), record.text), [], record.id);
      assert.match(record.text, normativeWords, record.id);
      if (record.level === "normative-statement") {
        assert.ok(record.leadInLine, record.id);
        assert.match(core[record.leadInLine - 1] ?? "", /MUST|^A conformant authorization server:$/u, record.id);
      } else {
        assert.equal(record.level, "must");
        assert.match(record.text, /\b(?:MUST|REQUIRED)\b/u);
      }
    }
  }
  assert.equal(dutyFor("authorization-request", "public")?.mustAccept?.recordId, "AS-1");
  assert.equal(dutyFor("lifecycle-recovery", "public")?.mustAccept?.recordId, "7.21-18");
  assert.equal(dutyFor("owner-review", "authenticated")?.mustAccept, undefined);
  assert.equal(dutyFor("token-exchange", "after-approval")?.mustAccept, undefined);
});

test("The adapter registry distinguishes the prior arrangement hooks from precise product calls", async () => {
  const { adapterMember, ARRANGEMENT_HOOKS } = await import("../src/harness/adapter-members.ts");
  assert.equal(ARRANGEMENT_HOOKS.size, 34);
  for (const name of ARRANGEMENT_HOOKS) {
    assert.equal(typeof name, "string");
    assert.ok(adapterMember(String(name)), String(name));
  }
  assert.deepEqual(adapterMember("blobFixture"), { kind: "control" });
  assert.deepEqual(adapterMember("issueGrant"), { kind: "product", requestClass: "grant-issuance", stage: "after-approval" });
  assert.deepEqual(adapterMember("authorization.review"), { kind: "product", requestClass: "owner-review", stage: "authenticated" });
  assert.equal(adapterMember("made-up-member"), undefined);
});

test("No unverified pending erratum can downgrade a refusal", async () => {
  const { PENDING_ERRATA, pendingErratumFor } = await import("../src/requirements/pending-errata.ts");
  assert.deepEqual(PENDING_ERRATA, []);
  assert.equal(pendingErratumFor("AS-1"), undefined);
  assert.equal(verdictOf(reason.pendingErrata("verified-programme-issue", "Example reason.").code), "warning");
});
