// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// A hosted pass-through service's report: what it owes, what the run observed of it, and who must act on each gap.

import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { registeredFamilyCases } from "../src/tests/family-registry.ts";
import { createPdppClientUnderTest } from "../src/harness/client-adapter.ts";
import type { HeldDataPassThrough } from "../src/harness/held-data-pass-through.ts";
import { familyPlanItems, makeContext, runCase, runFamilyAssertions } from "../src/harness/runner.ts";
import { openRecordReaderWith } from "../src/harness/standins/client-readers.ts";
import { createPassThroughStandIn } from "../src/harness/standins/pass-through-client.ts";
import { assessPlan, buildAssessmentPlan } from "../src/report/plan.ts";
import type { AssertionResult, CaseResult } from "../src/report/result.ts";
import { buildAssessmentReport, buildReport, exitCodeFor } from "../src/report/result.ts";
import type { TargetDeclarations } from "../src/requirements/declared-outcomes.ts";
import { sharedDuty } from "../src/requirements/other-party.ts";
import { SelfTestAdapter } from "../src/targets/self-test-adapter.ts";
import { CLIENT_CASES } from "../src/tests/client.ts";
import { HOSTED_C9_CASES } from "../src/tests/held-data-family-held.ts";
import { HELD_DATA_FAMILY_CASES } from "../src/tests/held-data-family.ts";
import { HOSTED_CLIENT_PROTOCOL_CASES } from "../src/tests/hosted-client-protocol.ts";
import { runLegacyFamilyAssertions, runLegacyFamilyCase } from "./legacy-outcome-kit.ts";
import { legacyRecord, selectedRow } from "./legacy-record-kit.ts";

const subject = { id: "hosted service", version: "1", limits: [] };
// A pull request or a repository address in the suite's source can name a private one. The guard names none: it lets
// through only the public repository this suite lives in.
const REPOSITORY_OR_PULL_REQUEST = /github\.com\/[\w.-]+\/[\w.-]+|\bPR #\d+|\/pull\/\d+/gu;
const PUBLIC_REFERENCES = new Set(["github.com/PDP-Connect/pdpp"]);
const RULING = /ruling/iu;
const SERVICE = {
  dataHolder: "the app that uses the service",
  holdsRecordPayload: false as const,
  source: "example/a.ts:1",
};

function familyCase(caseId: string) {
  const found = [...HOSTED_C9_CASES, ...HELD_DATA_FAMILY_CASES, ...HOSTED_CLIENT_PROTOCOL_CASES].find((item) => item.caseId === caseId);
  assert.ok(found, caseId);
  return found;
}

// ------------------------------------------------------------------- 1: no private reference in public text

function sourceFiles(directory: string): string[] {
  return readdirSync(directory).flatMap((name) => {
    const path = join(directory, name);
    return statSync(path).isDirectory() ? sourceFiles(path) : [path];
  });
}

test("the suite's source cites no pull request and no repository outside the public list", () => {
  const offending = sourceFiles(join(import.meta.dirname, "../src")).flatMap((path) =>
    (readFileSync(path, "utf8").match(REPOSITORY_OR_PULL_REQUEST) ?? [])
      .filter((reference) => !PUBLIC_REFERENCES.has(reference))
      .map((reference) => `${path}: ${reference}`)
  );
  assert.deepEqual(offending, []);
});

test("the guard finds a pull request number and a repository address that is not on the public list", () => {
  const found = "see PR #12, github.com/example-org/other-repo and github.com/PDP-Connect/pdpp".match(
    REPOSITORY_OR_PULL_REQUEST
  );
  assert.deepEqual(
    found?.filter((reference) => !PUBLIC_REFERENCES.has(reference)),
    ["PR #12", "github.com/example-org/other-repo"]
  );
});

// ------------------------------------------------------------------- 2 and 3: broker model records

const DATA_ACCESS_CASE = "CL-12/requests-detail-type-only-after-metadata-establishes-support";

function brokerModelReports(brokerModel: "broker-metadata-only" | undefined) {
  const testCase = familyCase(DATA_ACCESS_CASE);
  const plan = familyPlanItems(testCase);
  const results: AssertionResult[] = plan.map(({ caseId }) => ({
    caseId,
    outcome: "fail",
    detail: "The client forwarded the request without a support check.",
    evidence: [{ source: "Captured peer exchange", observation: "The peer fixture recorded HTTP 302." }],
    ...(brokerModel && { brokerModel }),
  }));
  const assessment = buildAssessmentReport({ subject, plan, results });
  const legacyCase: CaseResult = {
    caseId: DATA_ACCESS_CASE,
    requirementId: "CL-12",
    assertion: "The client requests the data-access type only after metadata establishes support.",
    outcome: "fail",
    detail: "The client forwarded the request without a support check.",
    observation: { kind: "adapter-observed", ...(brokerModel && { brokerModel }) },
  };
  const diagnostics = buildReport({
    suite: { name: "test", version: "1" },
    target: { id: "t", version: "1", baseUrl: "http://localhost:1", roles: ["client"] },
    run: { startedAt: "", finishedAt: "", timestampsFixed: true },
    cases: [legacyCase],
  });
  return { assessment, legacy: exitCodeFor(diagnostics) };
}

test("a failure against the suite's model of the broker gives the same exit code in both reports", () => {
  const modelled = brokerModelReports("broker-metadata-only");
  assert.ok(modelled.assessment.records.every((row) => selectedRow(row).verdict === "not-run"));
  assert.equal(modelled.assessment.exitCode, 2);
  assert.equal(modelled.legacy, modelled.assessment.exitCode);
  // An observed failure that no model produced still fails both.
  const observed = brokerModelReports(undefined);
  assert.equal(observed.assessment.exitCode, 1);
  assert.equal(observed.legacy, 1);
});

test("a broker-model record names the deployed-broker evidence it lacks and the model that ran", () => {
  const { assessment } = brokerModelReports("broker-metadata-only");
  for (const record of assessment.records) {
    assert.equal(selectedRow(record).brokerModel, "broker-metadata-only");
    assert.equal(legacyRecord(record).cause, "target");
    const [input = ""] = legacyRecord(record).missingInputs;
    assert.ok(input.includes("deployed broker"), input);
    assert.ok(input.includes("the broker's metadata check only (metadata HEAD)"), input);
    assert.ok(!RULING.test(legacyRecord(record).missingInputs.join(" ")), input);
  }
});

// ------------------------------------------------------------------- 4: CL-8 on a pass-through service

const PROVENANCE_CASES = [
  "CL-8/reads-source-kind-from-grant",
  "CL-8/unknown-source-kind-does-not-satisfy-known-kind-policy",
];
const passThrough: HeldDataPassThrough = {
  adapterId: "test-pass-through",
  grant: () => Promise.reject(new Error("not used by the provenance cases")),
  source: "Synthetic service: it stores no record payload.",
  stream: "fixture_stream",
};

test("CL-8 judges a pass-through service's part on evidence, never as not applicable", async () => {
  for (const [defects, expected] of [
    [[], "pass"],
    [["normalize-unknown-source-kind"], "fail"],
  ] as const) {
    // biome-ignore lint/performance/noAwaitInLoops: the clean and the faulty client each get their own fixture.
    const client = await createPdppClientUnderTest(defects, { declaresProvenancePolicy: false });
    try {
      for (const caseId of PROVENANCE_CASES) {
        const testCase = CLIENT_CASES.find((candidate) => candidate.caseId === caseId);
        assert.ok(testCase, caseId);
        // biome-ignore lint/performance/noAwaitInLoops: both cases share one fixture.
        const result = await runCase(testCase, {
          ...makeContext(new SelfTestAdapter(), []),
          client: {
            ...client,
            heldDataPassThrough: passThrough,
            openRecordReader: openRecordReaderWith(new Set(defects)),
          },
        });
        assert.equal(result.outcome, expected, `${caseId}: ${result.detail ?? ""}`);
      }
    } finally {
      await client.fixture.close();
    }
  }
});

/** A pass-through service that states no provenance policy of its own, as a hosted service does. */
function noOwnPolicy() {
  const standIn = createPassThroughStandIn();
  return {
    ...standIn,
    openClient: async (options = {}) => ({
      ...(await standIn.openClient({ ...options, declaresProvenancePolicy: false })),
      openRecordReader: openRecordReaderWith(new Set()),
    }),
  };
}

test("a CL-8 service-part pass stands only where the target declares the application's part", async () => {
  for (const caseId of PROVENANCE_CASES) {
    const testCase = familyCase(caseId);
    const [record] = testCase.requirements;
    // biome-ignore lint/performance/noAwaitInLoops: each case opens its own stand-in client.
    const [undeclared] = await runLegacyFamilyAssertions(testCase, { families: { heldData: noOwnPolicy() } });
    assert.equal(undeclared?.outcome, "not-verified", JSON.stringify(undeclared));
    assert.equal(undeclared.cause, "target");
    assert.ok(undeclared.missingInput.includes("hostedClientDuties"), undeclared.missingInput);
    const declarations: TargetDeclarations = {
      hostedClientService: SERVICE,
      hostedClientDuties: {
        [record.id]: sharedDuty(
          "2627",
          "The app reads source.kind from the grant and applies any provenance policy before first use.",
          "The service shows the app source.kind exactly as issued and makes no provenance decision.",
          [caseId]
        ),
      },
    };
    const [declared] = await runLegacyFamilyAssertions(testCase, {
      families: { heldData: noOwnPolicy() },
      declarations,
    });
    assert.equal(declared?.outcome, "pass", JSON.stringify(declared));
  }
});

// ------------------------------------------------------------------- 5: erasure records the service keeps

test("a declared service part no case observes is the suite's gap, or the target's when it omits a registered case", () => {
  const declarations: TargetDeclarations = {
    hostedClientService: SERVICE,
    hostedClientDuties: {
      "7.18-14": sharedDuty("1646", "The app limits use of retained data.", "The service relays.", [], "A case."),
      "7.18-15": sharedDuty("1646", "The app records the exception.", "The service records it.", [], "A case."),
    },
  };
  const plan = buildAssessmentPlan({ roles: ["client"], declarations });
  const report = assessPlan({ plan, results: [], subject });
  const record = (id: string) => report.records.find((row) => row.record.id === id);
  assert.equal(legacyRecord(record("7.18-14")).outcome, "not-verified");
  assert.equal(legacyRecord(record("7.18-14")).cause, "suite");
  assert.equal(legacyRecord(record("7.18-15")).outcome, "not-verified");
  assert.equal(legacyRecord(record("7.18-15")).cause, "target");
  assert.ok(
    legacyRecord(record("7.18-15")).missingInputs.some((input) =>
      input.includes("hosted-client/records-the-reported-retention-exception")
    ),
    JSON.stringify(legacyRecord(record("7.18-15")).missingInputs)
  );
});

const ERASURE_RECORD_CASES = [
  ["hosted-client/records-the-reported-retention-exception", "drop-retention-basis"],
  ["hosted-client/records-each-retention-end-in-its-reported-form", "record-retention-end-as-date"],
  ["hosted-client/keeps-the-missed-deadline-of-a-late-completion", "report-late-completion-on-time"],
] as const;

for (const [caseId, defect] of ERASURE_RECORD_CASES) {
  test(`${caseId} passes a conforming service and fails with ${defect}`, async () => {
    const clean = await runLegacyFamilyCase(familyCase(caseId), {
      families: { heldData: createPassThroughStandIn([], { keepsErasureRecord: true }) },
    });
    assert.equal(clean.outcome, "pass", JSON.stringify(clean).slice(0, 800));
    const faulty = await runLegacyFamilyCase(familyCase(caseId), {
      families: { heldData: createPassThroughStandIn([defect], { keepsErasureRecord: true }) },
    });
    assert.equal(faulty.outcome, "fail", JSON.stringify(faulty).slice(0, 800));
  });
}

test("the new erasure-record cases judge the service's part of 7.18-13b, 7.18-15 and 7.18-16 under a declared split", async () => {
  const duties = Object.fromEntries(
    ERASURE_RECORD_CASES.map(([caseId]) => {
      const [record] = familyCase(caseId).requirements;
      return [record.id, sharedDuty(String(record.coreLine), "The app's part.", "The service's part.", [caseId])];
    })
  );
  const declarations: TargetDeclarations = { hostedClientService: SERVICE, hostedClientDuties: duties };
  const plan = buildAssessmentPlan({ roles: ["client"], declarations });
  const results = (
    await Promise.all(
      ERASURE_RECORD_CASES.map(([caseId]) =>
        runFamilyAssertions(familyCase(caseId), {
          families: { heldData: createPassThroughStandIn([], { keepsErasureRecord: true }) },
          declarations,
        })
      )
    )
  ).flat();
  const report = assessPlan({ plan, results, subject });
  for (const id of Object.keys(duties)) {
    const row = report.records.find(({ record }) => record.id === id);
    assert.equal(legacyRecord(row).outcome, "pass", `${id}: ${JSON.stringify(legacyRecord(row).missingInputs)}`);
    assert.equal(selectedRow(row).scope?.assessedPart, "The service's part.");
  }
});

// ------------------------------------------------------------------- 6 and 7: what a pass-through record still lacks

test("7.18-18 on a pass-through service names the record members the suite lacks, as the suite's gap", async () => {
  const [result] = await runLegacyFamilyAssertions(
    familyCase("CL-26/instruction-record-matches-observed-events-and-parties"),
    {
      families: { heldData: createPassThroughStandIn([], { keepsErasureRecord: true }) },
    }
  );
  assert.equal(result?.outcome, "not-verified", JSON.stringify(result));
  assert.equal(result.cause, "suite");
  assert.ok(result.missingInput.includes("stopped use"), result.missingInput);
});

test("C9 measures the hosted reporting duties and leaves receiver custody to separate evidence", async () => {
  for (const caseId of ["CL-23/C9-event-legal-retention", "CL-23/C9-unknown-legal-retention"]) {
    // biome-ignore lint/performance/noAwaitInLoops: each case opens its own stand-in client.
    const results = await runLegacyFamilyAssertions(familyCase(caseId), {
      families: { heldData: createPassThroughStandIn() },
    });
    for (const id of ["7.18-17", "7-1648-0"]) {
      const result = results.find((row) => row.caseId.endsWith(`@${id}`));
      assert.equal(result?.outcome, "pass", JSON.stringify(result));
    }
    for (const id of ["C9-1", "C9-2", "C9-7", "CL-23b"]) {
      const result = results.find((row) => row.caseId.endsWith(`@${id}`));
      assert.ok(result?.outcome === "not-verified", JSON.stringify(result));
      assert.equal(result.cause, "target", JSON.stringify(result));
      assert.match(result.missingInput, /receiving application/u);
      assert.doesNotMatch(result.missingInput, /Statement to sign|held-data operation, storage/u);
    }
  }
});

test("C9 wire relay assertions are only allocated to the hosted service", () => {
  const plan = registeredFamilyCases().filter((item) =>
    /\/C9-(?:event|unknown)-legal-retention@/u.test(item.caseId)
  );
  assert.equal(plan.filter((item) => item.hostedClientOnly).length, 4);
  assert.ok(plan.filter((item) => item.hostedClientOnly).every((item) =>
    item.requirement.id === "7.18-17" || item.requirement.id === "7-1648-0"
  ));
  assert.ok(plan.some((item) => !item.hostedClientOnly && item.requirement.id === "C9-7"));
});
