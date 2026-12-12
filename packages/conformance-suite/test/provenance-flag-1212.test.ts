// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Protected risk: a pass, a not-applicable or an observed pass decided on a value the kit supplied (or on nothing the
// suite captured) counts toward a product's claim. With the provenance flag on, the result builder tags each deciding
// row from the recorder's own captures, ignores any tag the case wrote, and refuses the outcome. With the flag off the
// assessment is what it was before the flag existed.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, test } from "node:test";
import Ajv2020 from "ajv/dist/2020.js";
import { readBackRestart, restartReady } from "../src/controls/restart-read-back.ts";
import { installExchangeRecorder } from "../src/harness/case-exchanges.ts";
import type { AuthorizationFamily } from "../src/harness/families/authorization.ts";
import { withProvenanceFlag } from "../src/harness/provenance-mode.ts";
import { runFamilyAssertions } from "../src/harness/runner.ts";
import { createAuthorizationStandIn } from "../src/harness/standins/authorization.ts";
import type { DeployedEntry, ProvenanceEnforcement } from "../src/report/evidence-origin.ts";
import { boundOrigins } from "../src/report/evidence-origin.ts";
import { buildAssessmentPlan, legacyAssertionResults } from "../src/report/plan.ts";
import type {
  AssertionEvidence,
  AssertionPlanItem,
  AssertionResult,
  CaseResult,
  Evidence,
} from "../src/report/result.ts";
import { buildAssessmentReport } from "../src/report/result.ts";
import { AUTHORIZATION_CASES } from "../src/tests/authorization-family.ts";

const ON: ProvenanceEnforcement = {};
const SUBJECT = { id: "provenance test", version: "1", limits: [] };

const item = (
  rule: string,
  level: "must" | "should" = "must",
  legacy?: AssertionPlanItem["legacy"]
): AssertionPlanItem => ({
  caseId: `case/${rule}@${rule}`,
  requirement: {
    id: rule,
    role: "resource-server",
    coreLine: 1,
    text: `The duty of ${rule}.`,
    level,
    evidenceMethod: "exchange",
    trigger: { kind: "unconditional" },
  },
  ...(legacy && { legacy }),
});

const assess = (planned: AssertionPlanItem, result: AssertionResult, provenance?: ProvenanceEnforcement) =>
  buildAssessmentReport({ subject: SUBJECT, plan: [planned], results: [result], ...(provenance && { provenance }) });

/** An exchange the per-case recorder kept: only the recorder attaches `wire`. */
const exchange = (method: string, target: string, status: number, extra: Partial<Evidence> = {}): Evidence => ({
  request: { method, url: `<target-origin>${target}`, headers: {} },
  response: { status, headers: {}, body: "{}" },
  wire: { request: { target, headers: {} }, response: { body: "{}", headers: {} } },
  ...extra,
});

const outcomeOf = (report: ReturnType<typeof assess>) => {
  const [row] = [...report.required, ...report.should, ...report.may];
  return row;
};

const REFUSED = /refused for/u;

test("with the flag off the assessment carries no provenance and keeps an untagged pass", () => {
  const planned = item("RS-1");
  const result: AssertionResult = {
    caseId: planned.caseId,
    outcome: "pass",
    evidence: [
      { source: "Adapter-observed owner lifecycle", observation: "The review offers both grants." },
      { appended: true, source: "Exchange recorded", observation: "HTTP 200; GET /x" },
    ],
  };
  const report = assess(planned, result);
  assert.equal(report.provenance, undefined);
  const row = outcomeOf(report);
  assert.equal(row?.outcome, "pass");
  assert.deepEqual(row && "evidence" in row ? row.evidence : [], [
    { source: "Adapter-observed owner lifecycle", observation: "The review offers both grants." },
    { source: "Exchange recorded", observation: "HTTP 200; GET /x" },
  ]);
});

test("with the flag on a pass whose deciding row cites a recorded capture stands, tagged and with appended kept", () => {
  const planned = item("RS-1");
  const result = {
    caseId: planned.caseId,
    outcome: "pass",
    evidence: [
      { source: "Client read", observation: "HTTP 200; the page lists both records." },
      { appended: true, source: "Exchange recorded", observation: "HTTP 201; POST /setup" },
    ],
    exchanges: [exchange("GET", "/v1/streams/notes/records", 200), exchange("POST", "/setup", 201, { appended: true })],
  } as AssertionResult;
  const report = assess(planned, result, ON);
  assert.equal(report.provenance, "enforced");
  const row = outcomeOf(report);
  assert.equal(row?.outcome, "pass");
  assert.deepEqual(row && "evidence" in row ? row.evidence : [], [
    { source: "Client read", observation: "HTTP 200; the page lists both records.", origin: "product-capture" },
    { appended: true, source: "Exchange recorded", observation: "HTTP 201; POST /setup" },
  ]);
});

test("the schema requires a product capture on every deciding row of a flag-on pass", () => {
  const schema = JSON.parse(readFileSync(new URL("../schema/assessment-3.schema.json", import.meta.url), "utf8")) as {
    $id: string;
  };
  const ajv = new Ajv2020({ allErrors: true, strict: true });
  ajv.addSchema(schema);
  const check = ajv.getSchema(`${schema.$id}#/$defs/provenanceChecked`);
  assert.ok(check);
  const row = (evidence: readonly object[]) => ({ caseId: "c", outcome: "pass", evidence });
  const captured = { source: "s", observation: "HTTP 200", origin: "product-capture" };
  assert.equal(check(row([captured, { appended: true, source: "s", observation: "context" }])), true);
  assert.equal(check(row([captured, { source: "s", observation: "untagged" }])), false);
  assert.equal(check(row([{ ...captured, origin: "kit-supplied" }])), false);
  assert.equal(
    check({ caseId: "c", outcome: "fail", detail: "d", evidence: [{ source: "s", observation: "o" }] }),
    true
  );
});

test("with the flag on a case cannot tag its own row as a product capture", () => {
  const planned = item("RS-1");
  const forged: AssertionResult = {
    caseId: planned.caseId,
    outcome: "pass",
    evidence: [{ source: "kit member", observation: "Two grants offered.", origin: "product-capture" }],
  };
  assert.equal(assess(planned, forged).required[0]?.outcome, "pass", "flag off: unchanged");
  const row = outcomeOf(assess(planned, forged, ON));
  assert.equal(row?.outcome, "error");
  assert.ok(row && "reason" in row && REFUSED.test(row.reason.text));
});

test("with the flag on an uncited row beside a cited one is refused; a result citing no status binds to its captures", () => {
  const planned = item("RS-1");
  const captures = [exchange("POST", "/declarations", 400)];
  const mixed = {
    caseId: planned.caseId,
    outcome: "pass",
    evidence: [
      { source: "Adapter-observed owner lifecycle", observation: "Disconnect review offers both grants." },
      { source: "owner ending review", observation: "HTTP 400; refused" },
    ],
    exchanges: captures,
  } as AssertionResult;
  const refused = outcomeOf(assess(planned, mixed, ON));
  assert.equal(refused?.outcome, "error");
  assert.ok(refused && "reason" in refused && refused.reason.text.includes("Adapter-observed owner lifecycle"));
  const whole = { ...mixed, evidence: [{ source: "Declaration refused", observation: "The product refused it." }] };
  assert.equal(outcomeOf(assess(planned, whole as AssertionResult, ON))?.outcome, "pass");
});

test("with the flag on a not-applicable on a kit row and an observed pass with no capture are refused", () => {
  const planned = item("RS-2");
  const notApplicable: AssertionResult = {
    caseId: planned.caseId,
    outcome: "not-applicable",
    condition: { coreLine: 1, condition: "absent" },
    evidence: [{ source: "kit", observation: "The feature is not offered.", origin: "kit-supplied" }],
  };
  assert.equal(outcomeOf(assess(planned, notApplicable, ON))?.outcome, "error");
  const observedPass = {
    caseId: planned.caseId,
    outcome: "not-run",
    reason: { code: "input:statement-list", text: "The statement part." },
    evidence: [{ source: "case", observation: "Observed part held." }],
    observedPass: true,
  } as AssertionResult;
  const row = outcomeOf(assess(planned, observedPass, ON));
  assert.equal(row?.outcome, "error");
});

test("with the flag on a MUST fail on a kit row stands and a SHOULD fail is refused", () => {
  const supplied: [AssertionEvidence] = [{ source: "kit", observation: "Kit row.", origin: "kit-supplied" }];
  const must = item("RS-3", "must");
  const should = item("RS-4", "should");
  const fail = (planned: AssertionPlanItem): AssertionResult => ({
    caseId: planned.caseId,
    outcome: "fail",
    detail: "Observed violation.",
    evidence: supplied,
  });
  assert.equal(outcomeOf(assess(must, fail(must), ON))?.outcome, "fail");
  assert.equal(outcomeOf(assess(should, fail(should), ON))?.outcome, "error");
});

const entryAtPar: DeployedEntry = {
  authorizationEndpoint: "/pdpp/authorize",
  parEndpoint: "/api/pdpp/par",
  ownerStep: "owner-approves",
};
const grantRead = exchange("GET", "/v1/streams/notes/records", 200, {
  request: { method: "GET", url: "<target-origin>/v1/streams/notes/records", headers: { authorization: "[redacted]" } },
});
const redemption = exchange("POST", "/pdpp/v1/token", 200, {
  appended: true,
  wire: {
    request: { target: "/pdpp/v1/token", headers: {}, body: "grant_type=authorization_code&code=[redacted]" },
    response: { body: "{}", headers: {} },
  },
});

test("with the flag on a grant obtained outside the declared entry counts as kit-supplied", () => {
  const planned = item("RS-5");
  const read = (journey: readonly Evidence[]) =>
    ({
      caseId: planned.caseId,
      outcome: "pass",
      evidence: [{ source: "Client read", observation: "HTTP 200; both records." }],
      exchanges: [...journey, redemption, grantRead],
    }) as AssertionResult;
  const direct = read([exchange("POST", "/pdpp/v1/authorize", 302, { appended: true })]);
  const viaPar = read([
    exchange("POST", "/api/pdpp/par", 201, { appended: true }),
    exchange("GET", "/pdpp/authorize", 200, { appended: true }),
  ]);
  const refused = outcomeOf(assess(planned, direct, { deployedEntry: entryAtPar }));
  assert.equal(refused?.outcome, "error");
  assert.ok(refused && "reason" in refused && refused.reason.text.includes("/pdpp/v1/authorize"));
  assert.equal(outcomeOf(assess(planned, viaPar, { deployedEntry: entryAtPar }))?.outcome, "pass");
  assert.equal(outcomeOf(assess(planned, direct))?.outcome, "pass", "flag off: unchanged");
  const fromSetup = read([]);
  const setupRow = outcomeOf(
    assess(planned, { ...fromSetup, exchanges: [grantRead] } as AssertionResult, { deployedEntry: entryAtPar })
  );
  assert.ok(setupRow && "reason" in setupRow && setupRow.reason.text.includes("not in this case's capture"));
});

test("with the flag on the legacy bridge counts only deciding captures and no longer lends a case's exchanges to a record", () => {
  const perRecord = item("RS-6", "must", { caseId: "legacy/case", perRecord: true });
  const plan = { cases: [perRecord], entries: [], outOfScope: [] };
  const aggregate: CaseResult = {
    caseId: "legacy/case",
    requirementId: "RS-6",
    assertion: "The duty of RS-6.",
    outcome: "pass",
    durationMs: 1,
    evidence: [exchange("GET", "/v1/streams", 200)],
    byRecord: { "RS-6": { outcome: "pass" } },
  } as CaseResult;
  const [off] = legacyAssertionResults(plan, [aggregate]);
  const [on] = legacyAssertionResults(plan, [aggregate], { provenance: ON });
  assert.equal(off?.outcome, "pass");
  assert.equal(on?.outcome, "error", "a per-record pass names its own exchanges with the flag on");
  const whole = item("RS-7", "must", { caseId: "legacy/setup-only" });
  const setupOnly: CaseResult = {
    caseId: "legacy/setup-only",
    requirementId: "RS-7",
    assertion: "The duty of RS-7.",
    outcome: "pass",
    durationMs: 1,
    evidence: [exchange("POST", "/setup", 201, { appended: true })],
  } as CaseResult;
  const wholePlan = { cases: [whole], entries: [], outOfScope: [] };
  assert.equal(legacyAssertionResults(wholePlan, [setupOnly])[0]?.outcome, "pass");
  assert.equal(legacyAssertionResults(wholePlan, [setupOnly], { provenance: ON })[0]?.outcome, "error");
  const own = item("RS-8", "must", { caseId: "legacy/case" });
  const [tagged] = legacyAssertionResults({ cases: [own], entries: [], outOfScope: [] }, [aggregate], {
    provenance: ON,
  });
  assert.equal(tagged?.outcome, "pass");
  assert.ok(tagged && "evidence" in tagged);
  assert.ok(
    tagged.evidence?.every(({ origin }) => origin === "product-capture"),
    "the bridge tags its rows"
  );
});

test("the harness drops a case's own product-capture claim and keeps a kit-supplied one", () => {
  const rows: AssertionEvidence[] = [
    { source: "a", observation: "HTTP 200; read", origin: "product-capture" },
    { source: "b", observation: "No status", origin: "product-capture" },
    { source: "c", observation: "Kit said so", origin: "kit-supplied" },
  ];
  assert.deepEqual(
    boundOrigins(rows, [exchange("GET", "/v1/x", 200)]).map(({ origin }) => origin),
    ["product-capture", undefined, "kit-supplied"]
  );
});

test("with the flag on a restart stands only when the suite reads the deployment back", async () => {
  let restarted = 0;
  const restart = () => {
    restarted += 1;
    return Promise.resolve({
      outcome: "observed",
      origin: "kit-supplied",
      source: "case",
      observation: { state: "ready" },
    } as const);
  };
  const off = await withProvenanceFlag(false, () => readBackRestart(undefined, restart, restartReady));
  assert.ok("value" in off);
  const missing = await withProvenanceFlag(true, () => readBackRestart(undefined, restart, restartReady));
  assert.ok("stop" in missing && missing.stop.text.includes("read-back"));
  assert.equal(restarted, 1, "with the flag on and no read-back the restart is not trusted");
});

test("with the flag on a restart read back by the suite stands, and one whose read changes is stopped", async () => {
  const restart = () =>
    Promise.resolve({
      outcome: "observed",
      origin: "kit-supplied",
      source: "case",
      observation: { state: "ready" },
    } as const);
  const bodies = ["grant g1", "grant g1", "grant g1", "no such grant"];
  const read = () => Promise.resolve({ status: 200, body: bodies.shift() ?? "" });
  const readBack = { discoveryUrl: `${baseUrl}/.well-known/oauth-authorization-server`, read };
  const held = await withProvenanceFlag(true, () => readBackRestart(readBack, restart, restartReady));
  assert.ok("value" in held);
  const lost = await withProvenanceFlag(true, () => readBackRestart(readBack, restart, restartReady));
  assert.ok("stop" in lost && lost.stop.text.includes("different body"));
});

// A real audited case, driven end to end: AS-3a decides 7-1379-5 on the client the family adapter hands it
// (target-supplied-21.tsv: family.client). Its requests reach the recorder as a live product's would.
const server = createServer((_request, response) => {
  response.setHeader("content-type", "application/json");
  response.end("{}");
});
let baseUrl = "";
before(async () => {
  installExchangeRecorder();
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(() => {
  server.closeAllConnections();
  server.close();
});

function recorded(): AuthorizationFamily {
  const base = createAuthorizationStandIn();
  return {
    ...base,
    request: async (request) => {
      await fetch(`${baseUrl}${new URL(request.url).pathname}`, { method: request.method === "GET" ? "GET" : "POST" });
      return base.request(request);
    },
  };
}

test("an audited kit-decided pass (AS-3a, 7-1379-5) is refused with the flag on and unchanged with it off", async () => {
  const testCase = AUTHORIZATION_CASES.find((candidate) => candidate.caseId.startsWith("AS-3a/"));
  assert.ok(testCase);
  const results = await runFamilyAssertions(testCase, { families: { authorization: recorded() } });
  const result = results.find(({ caseId }) => caseId.endsWith("@7-1379-5"));
  assert.equal(result?.outcome, "pass", "the case passes on the stand-in");
  const planned = buildAssessmentPlan({ roles: ["authorization-server", "resource-server"] }).cases.find(
    ({ caseId }) => caseId === result?.caseId
  );
  assert.ok(planned && result);
  const off = outcomeOf(assess(planned, result));
  assert.equal(off?.outcome, "pass", "flag off: unchanged");
  const on = outcomeOf(assess(planned, result, ON));
  assert.equal(on?.outcome, "error", "flag on: refused");
  assert.ok(on && "reason" in on && REFUSED.test(on.reason.text), on && "reason" in on ? on.reason.text : "");
  process.stdout.write(`# AS-3a@7-1379-5 with the flag on: ${on && "reason" in on ? on.reason.text : ""}\n`);
});
