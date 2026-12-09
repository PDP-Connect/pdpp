// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import type { TargetAdapter } from "../src/harness/adapter.ts";
import type { AuthorizationFamily } from "../src/harness/families/authorization.ts";
import type { AnswerAttributionReceipt } from "../src/harness/product-answer.ts";
import { ProductAnswer } from "../src/harness/product-answer.ts";
import { makeContext, runCase, runFamilyAssertions } from "../src/harness/runner.ts";
import { createAuthorizationStandIn } from "../src/harness/standins/authorization.ts";
import type { AssessmentPlan, PlannedRecord } from "../src/report/plan.ts";
import { legacyAssertionResults } from "../src/report/plan.ts";
import type { AssertionPlanItem, AssessedAssertion } from "../src/report/result.ts";
import { assessRecords } from "../src/report/result.ts";
import { reason } from "../src/report/verdict.ts";
import { requirementRecord } from "../src/requirements/records/index.ts";
import { AUTHORIZATION_CASES } from "../src/tests/authorization-family.ts";
import { judgeRefusals, reviewFrom } from "../src/tests/authorization-family-support.ts";

const noCall = (): Promise<never> =>
  Promise.reject(new Error("This fixture never contacts a target, opens a review, or provisions a grant."));

const SENT_PARAMETERS = /sentParameters/u;
const answering = (member: string, detail: ConstructorParameters<typeof ProductAnswer>[1]) => (): Promise<never> =>
  Promise.reject(new ProductAnswer(member, detail));

const inertTarget: TargetAdapter = {
  targetId: "inert-refusal",
  targetVersion: "1",
  baseUrl: "https://example.invalid",
  roles: ["authorization-server"],
  capabilities: {
    incrementalSync: false,
    ownerTokens: false,
    separatedDeployment: false,
    selfExport: false,
    singleUseGrants: false,
    views: false,
  },
  setup: noCall,
  teardown: noCall,
  issueGrant: noCall,
  revokeGrant: noCall,
  ownerToken: noCall,
};

const validPublic: AnswerAttributionReceipt = {
  request: { kind: "valid" },
  translation: { kind: "direct" },
  errorCode: "invalid_request",
};

function runRecordedRefusal(requirementId: string, action: () => Promise<never>) {
  return runCase(
    {
      caseId: `${requirementId}/inert-recorded-refusal`,
      requirementId,
      assertion: "Attribute this already observed refusal.",
      run: action,
    },
    makeContext(inertTarget, [])
  );
}

test("the real runner fails the proven acceptance duty and protects the dependent", async () => {
  const answer = answering("authorization.submit", { status: 400, attribution: validPublic });
  const own = await runRecordedRefusal("AS-1", answer);
  assert.equal(own.outcome, "fail");
  const dependent = await runRecordedRefusal("AS-2", answer);
  assert.equal(dependent.outcome, "not-run");
  assert.equal(dependent.reason?.code, "blocked-by:AS-1");
  assert.equal(dependent.violation?.recordId, "AS-1");
});

test("a permitted bound refusal is not a Fail, and a transient or unbound answer proves no duty failed", async () => {
  const allowed = await runRecordedRefusal(
    "AS-2",
    answering("authorization.request-review", {
      status: 403,
      attribution: {
        request: { kind: "owner-dependent", when: "owner-dependent" },
        translation: { kind: "direct" },
        interaction: "after",
        errorCode: "access_denied",
        refusalForm: "required",
      },
    })
  );
  assert.equal(allowed.outcome, "not-run");
  assert.equal(allowed.reason?.code, "fixture:owner-eligible-state");
  const transient = await runRecordedRefusal(
    "AS-1",
    answering("authorization.submit", { status: 503, attribution: validPublic })
  );
  assert.equal(transient.outcome, "inconclusive");
  assert.equal(transient.reason?.code, "rerun");
  const unbound = await runRecordedRefusal("AS-1", answering("authorization.submit", { status: 400 }));
  assert.equal(unbound.outcome, "not-run");
  assert.equal(unbound.reason?.code, "product-answered:authorization.submit");
});

test("an already observed public review refusal is attributed without opening a review", async () => {
  const family: Pick<AuthorizationFamily, "client" | "review"> = {
    client: { id: "unused-inert-client", redirectUri: "urn:fixture:unused-return" },
    review: noCall,
  };
  const outcome = await runRecordedRefusal("AS-1", async () => {
    await reviewFrom(family, new Response(null, { status: 400 }), undefined, validPublic);
    return noCall();
  });
  assert.equal(outcome.outcome, "fail");
});

test("a positive control's bound refusal blocks rather than deciding the associated probe", () => {
  const result = judgeRefusals(
    {
      controlsAccepted: [false],
      controlsRefusedPublic: [true],
      probesAccepted: [false],
      probesRefused: [true],
      probesUnanswered: [false],
    },
    [0],
    "inert bound observation",
    undefined,
    new Map()
  );
  assert.equal(result.outcome, "not-run");
  assert.equal(result.outcome === "not-run" ? result.reason.code : null, "blocked-by:AS-1");
});

function planned(recordId: string, caseId: string, legacy?: string) {
  const record = requirementRecord(recordId);
  assert.ok(record);
  const item: AssertionPlanItem = { caseId, requirement: record, ...(legacy ? { legacy: { caseId: legacy } } : {}) };
  const entry: PlannedRecord = { kind: "cases", record, cases: [item] };
  return { entry, item };
}

test("the report folds a real blocker violation before resolving its dependent", () => {
  const own = planned("AS-1", "acceptance");
  const other = planned("AS-2c", "dependent");
  const evidence = [{ source: "inert receipt", observation: "The valid public request was refused." }] as const;
  const results = new Map<string, AssessedAssertion>([
    [
      own.item.caseId,
      {
        ...own.item,
        outcome: "pass",
        evidence: [{ source: "inert receipt", observation: "Another observation passed." }],
      },
    ],
    [
      other.item.caseId,
      {
        ...other.item,
        outcome: "not-run",
        reason: reason.blockedBy("AS-1", "Needs the acceptance duty."),
        violation: { recordId: "AS-1", detail: "A valid public request was refused.", evidence },
      },
    ],
  ]);
  const rows = assessRecords([own.entry, other.entry], results, []);
  const blocker = rows.find(({ record }) => record.id === "AS-1");
  const dependent = rows.find(({ record }) => record.id === "AS-2c");
  assert.ok(blocker?.state === "selected" && dependent?.state === "selected");
  assert.equal(blocker.verdict, "fail");
  assert.equal(blocker.violations?.[0]?.caseId, "dependent");
  assert.deepEqual(blocker.violations?.[0]?.evidence, evidence);
  assert.equal(dependent.verdict, "not-run");
  assert.equal(dependent.reasons[0]?.code, "blocked-by:AS-1");
});

test("the legacy bridge keeps the original stop reason for the assessment", async () => {
  const run = await runRecordedRefusal("AS-1", answering("authorization.submit", { status: 503 }));
  const scoped = planned("AS-1", "translated-run", run.caseId);
  const plan: AssessmentPlan = { cases: [scoped.item], entries: [scoped.entry], outOfScope: [] };
  const [row] = legacyAssertionResults(plan, [run]);
  assert.equal(row?.outcome, "inconclusive");
  assert.equal(row?.outcome === "inconclusive" ? row.reason.code : null, "rerun");
});

test("a refused setup control is Not run naming the control, and a transport failure is Inconclusive (K1, K2)", async () => {
  const refused = await runRecordedRefusal("AS-1", answering("revokeGrant", { status: 403 }));
  assert.equal(refused.outcome, "not-run");
  assert.equal(refused.reason?.code, "control:revokeGrant");
  const silent = await runRecordedRefusal("AS-1", answering("revokeGrant", { status: 503 }));
  assert.equal(silent.outcome, "inconclusive");
});

// The real case reaches the refusal through the real OAuth client, with no receipt written by the test.
const displayCase = AUTHORIZATION_CASES.find(({ caseId }) =>
  caseId.endsWith("/authorization-family-requested-streams-and-fields-displayed")
);

type Entry = "accepts" | "refuses-json" | "refuses-redirect";
type Reported = "same" | "different" | "none";

/** A refusal of the valid request in either wire shape an authorization endpoint answers with. */
function refusalOf(entry: Entry, redirectUri: string): Response {
  if (entry === "refuses-json") {
    return Response.json({ error: "invalid_request" }, { status: 400 });
  }
  const location = `${redirectUri}?error=invalid_request&state=synthetic-authorization-state`;
  return new Response(null, { status: 302, headers: { location } });
}

function decodedQuery(url: URL): Record<string, unknown> {
  const decoded: Record<string, unknown> = {};
  for (const [name, value] of url.searchParams) {
    decoded[name] = name === "authorization_details" || name === "client_display" ? JSON.parse(value) : value;
  }
  return decoded;
}

/** The suite's own authorization stand-in with its client-facing entry played by an adapter that may refuse or mistranslate. */
function playedFamily(entry: Entry, reported: Reported | "direct") {
  const standIn = createAuthorizationStandIn();
  const sent = new WeakMap<Response, Record<string, unknown>>();
  const played =
    reported === "direct"
      ? undefined
      : {
          exchangeOf: (response: Response) => (sent.has(response) ? "Played authorization entry" : undefined),
          missing: "a client-reachable authorization entry",
          ...(reported === "none"
            ? {}
            : {
                sentParameters: (response: Response) => {
                  const params = sent.get(response);
                  return reported === "same" || params === undefined
                    ? params
                    : { ...params, authorization_details: [] };
                },
              }),
        };
  return new Proxy(standIn, {
    get(target, property) {
      if (property === "request") {
        return async (request: Request) => {
          const url = new URL(request.url);
          const entryRequest = request.method === "GET" && url.searchParams.has("authorization_details");
          const refuses = entryRequest && entry !== "accepts";
          const response = refuses ? refusalOf(entry, target.client.redirectUri) : await target.request(request);
          if (entryRequest && played) {
            sent.set(response, decodedQuery(url));
          }
          return response;
        };
      }
      return property === "playedEntry" ? played : Reflect.get(target, property, target);
    },
  });
}

async function runDisplayCase(entry: Entry, reported: Reported | "direct") {
  assert.ok(displayCase);
  const [result] = await runFamilyAssertions(displayCase, {
    families: { authorization: playedFamily(entry, reported) },
  });
  assert.ok(result);
  return result;
}

test("the real family case attributes a refused valid request in both of its wire shapes", async () => {
  const entries = ["refuses-json", "refuses-redirect"] as const;
  const results = await Promise.all(entries.map((entry) => runDisplayCase(entry, "direct")));
  for (const [index, result] of results.entries()) {
    const label = entries[index] ?? "entry";
    assert.equal(result.outcome, "not-run", label);
    assert.ok(result.outcome === "not-run" && "violation" in result, label);
    assert.equal(result.reason.code, "blocked-by:AS-1", label);
    assert.equal(result.violation.recordId, "AS-1", label);
  }
  assert.equal((await runDisplayCase("accepts", "direct")).outcome, "pass");
});

test("a played entry's reported parameters decide who owns a refusal (X1, X2, X3 and a verified A2)", async () => {
  const verified = await runDisplayCase("refuses-json", "same");
  assert.equal(verified.outcome === "not-run" ? verified.reason.code : verified.outcome, "blocked-by:AS-1");
  const mismatches = await Promise.all(
    (["refuses-json", "accepts"] as const).map((entry) => runDisplayCase(entry, "different"))
  );
  for (const mismatch of mismatches) {
    assert.equal(mismatch.outcome === "error" ? mismatch.reason.code : mismatch.outcome, "adapter-error");
  }
  const unreported = await runDisplayCase("refuses-json", "none");
  assert.equal(unreported.outcome === "error" ? unreported.reason.code : unreported.outcome, "adapter-error");
  assert.match(unreported.outcome === "error" ? unreported.reason.text : "", SENT_PARAMETERS);
  assert.equal((await runDisplayCase("accepts", "none")).outcome, "pass");
  assert.equal((await runDisplayCase("accepts", "same")).outcome, "pass");
});

test("a Fail proven by the duty table stays a Fail on a Section 9 item, and any other Fail there stays an Error", () => {
  const own = planned("AS-1", "acceptance");
  const evidence = [{ source: "inert receipt", observation: "The valid public request was refused." }] as const;
  const verdictOf = (registeredDuty: boolean) => {
    const results = new Map<string, AssessedAssertion>([
      [
        own.item.caseId,
        {
          ...own.item,
          outcome: "fail",
          detail: "A valid request was refused.",
          evidence,
          ...(registeredDuty && { registeredDuty: true as const }),
        },
      ],
    ]);
    const [row] = assessRecords([own.entry], results, []);
    assert.ok(row?.state === "selected");
    return row.verdict;
  };
  assert.equal(verdictOf(true), "fail");
  assert.equal(verdictOf(false), "error");
});
