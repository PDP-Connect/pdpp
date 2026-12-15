// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The suite's reference publishers. Each target builds a conforming document of one publisher or runtime role, and
// twins of it that each break one rule, so a check that cannot fail shows up. The documents are synthetic: they come
// from no product, and a pass against them shows the check works, never that a product conforms. A tester points the
// check at the document the same way they point it at their own: by file and SHA-256 digest.

/** biome-ignore-all lint/suspicious/noExplicitAny: the twins edit synthetic JSON documents in place. */

import { caseRole } from "../report/requirements.ts";
import { section9ScenarioId } from "../report/section9-scenarios.ts";
import type { CaseResult } from "../report/result.ts";
import { buildReport } from "../report/result.ts";
import { shareableReport } from "../report/shareable.ts";
import type { Role } from "../requirements/catalog.ts";
import { ALL_CASES, SUITE } from "../suite.ts";
import { sha256 } from "./finding.ts";
import type { RuntimeFault } from "./reference-runtime.ts";
import { referenceRuntime } from "./reference-runtime.ts";

export interface ReferenceDocument {
  /** Rules the twin must fail. Empty for the conforming document. */
  readonly breaks: readonly string[];
  readonly bytes: Buffer;
  /** Digest pinned in the expected file. A report names the suite digest, so it is built fresh and not pinned. */
  readonly pinned: boolean;
}

type Mutator<T> = (document: T) => void;
type Loose = any;

const json = (value: unknown) => Buffer.from(`${JSON.stringify(value, null, 2)}\n`);
const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value));
const REFERENCE_SUBJECT = { id: "reference-client", version: "1" };
export const REFERENCE_REPORT_ROLES = ["client", "authorization-server"] as const satisfies readonly Role[];

function twin<T = Loose>(base: T, breaks: readonly string[], mutate: Mutator<T>, pinned: boolean): ReferenceDocument {
  const copy = clone(base);
  mutate(copy);
  return { breaks, bytes: json(copy), pinned };
}

type Target = Readonly<Record<string, ReferenceDocument>>;

// ---------------------------------------------------------------- collection runtime

/** What the reference runtime emits, and what each output fault of its twin breaks. */
const RUNTIME_OUTPUT_FAULTS: Readonly<Record<string, { readonly fault: RuntimeFault; readonly breaks: readonly string[] }>> = {
  "delete-without-key-field": { fault: "delete-omits-primary-key-field", breaks: ["4.6-1a", "4.6-9a"] },
  "key-component-not-a-string": { fault: "emits-compound-key-component-as-number", breaks: ["4.6-2", "4.6-5a", "4.6-9a"] },
  "empty-key": { fault: "emits-empty-key", breaks: ["4.6-5a"] },
  "key-normalized": { fault: "normalizes-key-to-nfd", breaks: ["4.6-5a", "4.6-9a"] },
  "key-order-swapped": { fault: "reverses-compound-key-order", breaks: ["4.6-9a"] },
  "record-on-undeclared-stream": { fault: "emits-record-on-undeclared-stream", breaks: ["4.6-9a"] },
  "op-neither-upsert-nor-delete": { fault: "emits-unknown-op", breaks: ["4.6-1a"] },
  "undeclared-record-with-a-numeric-key": {
    fault: "emits-undeclared-record-with-a-numeric-key",
    breaks: ["4.6-2", "4.6-5a", "4.6-9a"],
  },
  "stream-declared-twice": { fault: "declares-a-stream-twice", breaks: ["4.6-1a", "4.6-9a"] },
};

function runtimeTarget(): Target {
  return {
    conforming: { breaks: [], bytes: json(referenceRuntime().output()), pinned: true },
    ...Object.fromEntries(
      Object.entries(RUNTIME_OUTPUT_FAULTS).map(([name, { fault, breaks }]) => [
        name,
        { breaks, bytes: json(referenceRuntime([fault]).output()), pinned: true },
      ])
    ),
  };
}

// ---------------------------------------------------------------- conformance report publisher

const DEPLOYMENT = {
  adapterId: "reference-adapter",
  operationSurfaces: ["erasure"],
  storageSurfaces: ["held records"],
  failureDomains: ["local store"],
  cessationPoint: "the fixture's use queue is drained and refuses new work",
  testClock: {
    clock: "the fixture's isolated test clock",
    receivedAt: "2026-12-01T00:00:00.000Z",
    cancelledAt: "2026-12-01T00:00:00.100Z",
    completedAt: "2026-12-01T00:00:00.200Z",
  },
  backups: { stores: ["nightly snapshot"], keys: ["snapshot key"], recoveryPaths: ["restore from snapshot"] },
};
const O9 = "CL-31/O9-non-identifiability-confers-no-disclosure";

/** The reference client's case results: every client case passes on the reference deployment, and O9 does not apply. */
function referenceCases(): readonly CaseResult[] {
  return ALL_CASES.filter((entry) => caseRole(entry.caseId) === "client").map(
    (entry): CaseResult =>
      entry.caseId === O9
        ? ({
            ...entry,
            outcome: "not-applicable",
            applicability: {
              // The Core condition of O9a-1, as the suite's record data holds it.
              condition: {
                condition: "Not applicable until a supported registered profile can supply valid processing authority",
                coreLine: 2707,
              },
              evidence: [
                { source: "adapter declaration", observation: "The fixture declares no supported registered profile." },
              ],
            },
          } as CaseResult)
        : ({
            ...entry,
            outcome: "pass",
            observation: { kind: entry.observation?.kind ?? "protocol-visible", deployment: DEPLOYMENT },
          } as CaseResult)
  );
}

const REFERENCE_SUITE = { ...SUITE, revision: "a".repeat(40), dirty: false };

function referenceReport() {
  const cases = referenceCases();
  return buildReport({
    suite: REFERENCE_SUITE,
    target: {
      ...REFERENCE_SUBJECT,
      baseUrl: "https://reference.invalid",
      roles: REFERENCE_REPORT_ROLES,
    },
    run: { startedAt: "2026-12-01T00:00:00Z", finishedAt: "2026-12-01T00:00:01Z", timestampsFixed: true },
    cases,
    registeredCases: ALL_CASES,
  });
}

interface ReportDocument {
  clauseCases: { caseId: string; outcome: string; applicability?: unknown }[];
  requirements: { cases: { caseId: string; outcome: string; applicability?: unknown }[] }[];
  section9Scenarios: {
    id: string;
    assertions: {
      id: string;
      kind: string;
      verdict: string;
      reasons: unknown[];
      evidenceByRole: { role: string; outcome: string }[];
      observation?: { kind?: string; deployment?: Loose };
      sourcedAbsence?: unknown;
    }[];
  }[];
}

function assertionsOf(document: ReportDocument, scenario: (id: string) => boolean) {
  return document.section9Scenarios.filter(({ id }) => scenario(id)).flatMap(({ assertions }) => assertions);
}

function claimPass(assertion: ReportDocument["section9Scenarios"][number]["assertions"][number]) {
  assertion.verdict = "pass";
  assertion.reasons = [];
}

const allCases = (document: ReportDocument) => [
  ...document.clauseCases,
  ...document.requirements.flatMap(({ cases }) => cases),
];

function mustFind<T>(value: T | undefined, what: string): T {
  if (value === undefined) {
    throw new Error(`The reference report holds no ${what}: the suite's cases changed. Update the reference.`);
  }
  return value;
}

/**
 * Edit the deployment of the first adapter-observed pass in one scenario. The full report carries that deployment twice
 * (on the assertion and on its case result) and the check holds the two equal, so a fault edits both.
 */
function editObserved(document: ReportDocument, scenario: string, edit: (deployment: Loose) => void): void {
  const row = mustFind(
    assertionsOf(document, (id) => id === scenario).find(
      (a) => a.kind === "adapter-observed" && a.verdict === "pass" && a.observation?.deployment
    ),
    `adapter-observed ${scenario} pass with a deployment`
  );
  edit(row.observation?.deployment as Loose);
  for (const result of allCases(document).filter(({ caseId }) => caseId === row.id)) {
    edit((result as unknown as { observation: { deployment: Loose } }).observation.deployment);
  }
}

const observedPassOutsideC2C8 = (document: ReportDocument) =>
  assertionsOf(document, (id) => id !== "C2" && id !== "C8" && !id.startsWith("O")).find(
    (a) => a.kind === "adapter-observed" && a.verdict === "pass"
  );

/**
 * Add a passed case, with its case result, to a scenario of the report, as a copy of a client pass made protocol-visible
 * (no deployment to describe). `roles` is the evidence the row lists.
 */
function addClientPass(document: ReportDocument, id: string, scenario: string, roles: readonly string[]): void {
  const source = mustFind(
    assertionsOf(document, () => true).find((a) => isPass(a) && caseRole(a.id) === "client"),
    "client pass"
  );
  const row = structuredClone(source);
  row.id = id;
  row.kind = "protocol-visible";
  row.observation = { kind: "protocol-visible" } as never;
  row.evidenceByRole = roles.map((role) => ({ role, outcome: "tested" }));
  const home =
    document.section9Scenarios.find((entry) => entry.id === scenario) ??
    document.section9Scenarios[document.section9Scenarios.push({ id: scenario, assertions: [] }) - 1];
  mustFind(home, "scenario").assertions.push(row);
  const result = mustFind(
    allCases(document).find(({ caseId }) => caseId === source.id),
    "case result of the copied pass"
  );
  document.clauseCases.push({ ...structuredClone(result), caseId: id, observation: { kind: "protocol-visible" } } as never);
}

const isPass = (assertion: { verdict: string }) => assertion.verdict === "pass";

const unproven = (assertion: { verdict: string }) =>
  assertion.verdict !== "pass" && assertion.verdict !== "not-applicable";

/** A report whose own form is broken fails every rule of the report check that reads its rows. */
const EVERY_REPORT_RULE = [
  "C2-2",
  "C2-3",
  "C7-2",
  "C8-4",
  "C8-5",
  "HD-report-2",
  "HD-report-3",
  "HD-test-1",
  "HD-test-2",
  "IR-report-2",
  "O9a-1",
];

function reportTargets(): { full: Target; shareable: Target } {
  const report = referenceReport();
  const full = JSON.parse(JSON.stringify(report)) as ReportDocument;
  const shareable = JSON.parse(JSON.stringify(shareableReport(report))) as ReportDocument;
  const faults = (base: ReportDocument, visible: boolean): Target => ({
    conforming: { breaks: [], bytes: json(base), pinned: false },
    "unverified-assertion-reported-as-passed": twin(
      base,
      ["HD-report-2"],
      (d) =>
        claimPass(
          mustFind(assertionsOf(d, (id) => !id.startsWith("O")).find(unproven), "unproven P, C or D assertion")
        ),
      false
    ),
    "unverified-disclosure-assertion-reported-as-passed": twin(
      base,
      ["IR-report-2"],
      (d) => claimPass(mustFind(assertionsOf(d, (id) => id.startsWith("O")).find(unproven), "unproven O assertion")),
      false
    ),
    "not-applicable-without-evidence": twin(
      base,
      ["HD-test-2", "O9a-1"],
      (d) => {
        for (const row of allCases(d).filter(({ caseId }) => caseId === O9)) {
          row.applicability = undefined;
        }
      },
      false
    ),
    "pass-with-no-role-evidence": twin(
      base,
      // The shareable form's classification check also reads the role evidence of each row.
      visible ? ["HD-report-2"] : ["HD-report-2", "9.4-1"],
      (d) => {
        mustFind(assertionsOf(d, (id) => !id.startsWith("O")).find(isPass), "P, C or D pass").evidenceByRole = [];
      },
      false
    ),
    "disclosure-pass-with-no-role-evidence": twin(
      base,
      visible ? ["IR-report-2"] : ["IR-report-2", "9.5-1"],
      (d) => {
        mustFind(assertionsOf(d, (id) => id.startsWith("O")).find(isPass), "O pass").evidenceByRole = [];
      },
      false
    ),
    "pass-without-its-case-result": twin(
      base,
      ["HD-report-2"],
      (d) => {
        const row = mustFind(assertionsOf(d, (id) => !id.startsWith("O")).find(isPass), "P, C or D pass");
        d.clauseCases = d.clauseCases.filter(({ caseId }) => caseId !== row.id);
        for (const requirement of d.requirements) {
          requirement.cases = requirement.cases.filter(({ caseId }) => caseId !== row.id);
        }
      },
      false
    ),
    "not-applicable-names-a-condition-core-does-not-have": twin(
      base,
      ["HD-test-2", "O9a-1"],
      (d) => {
        for (const row of allCases(d).filter(({ caseId }) => caseId === O9)) {
          (row.applicability as { condition: { condition: string } }).condition.condition = "The client says so.";
        }
      },
      false
    ),
    "not-applicable-without-a-case-result-or-role-evidence": twin(
      base,
      visible ? ["HD-test-2", "O9a-1"] : ["HD-test-2", "O9a-1", "9.5-1"],
      (d) => {
        d.clauseCases = d.clauseCases.filter(({ caseId }) => caseId !== O9);
        for (const requirement of d.requirements) {
          requirement.cases = requirement.cases.filter(({ caseId }) => caseId !== O9);
        }
        for (const assertion of assertionsOf(d, (id) => id.startsWith("O9")).filter(({ id }) => id === O9)) {
          Object.assign(assertion, { applicableWhen: "x", sourcedAbsence: { source: "me" } });
          assertion.evidenceByRole = [];
        }
      },
      false
    ),
    "pass-evidence-without-a-role": twin(
      base,
      visible ? ["HD-report-2", "HD-test-2"] : ["HD-report-2", "HD-test-2", "9.4-1"],
      (d) => {
        mustFind(assertionsOf(d, (id) => !id.startsWith("O")).find(isPass), "P, C or D pass").evidenceByRole = [
          { outcome: "tested" } as never,
        ];
      },
      false
    ),
    "pass-evidence-names-a-role-the-report-does-not-claim": twin(
      base,
      visible ? ["HD-report-2"] : ["HD-report-2", "9.4-1"],
      (d) => {
        const row = mustFind(assertionsOf(d, (id) => !id.startsWith("O")).find(isPass), "P, C or D pass");
        row.evidenceByRole = [{ role: "resource-server", outcome: "tested" }];
      },
      false
    ),
    // N1: the not-applicable path read evidence for a role the report does not claim.
    "not-applicable-evidence-names-a-role-the-report-does-not-claim": twin(
      base,
      visible ? ["HD-test-2", "O9a-1"] : ["HD-test-2", "O9a-1", "9.5-1"],
      (d) => {
        for (const row of assertionsOf(d, (id) => id === "O9")) {
          row.evidenceByRole = [{ role: "resource-server", outcome: "not-applicable" }];
        }
      },
      false
    ),
    // N2: the not-applicable path never compared the assertion's kind with its case observation's kind.
    "not-applicable-kind-differs-from-the-case-observation": twin(
      base,
      visible ? ["HD-test-2", "O9a-1"] : ["HD-test-2", "O9a-1", "9.5-1"],
      (d) => {
        for (const row of assertionsOf(d, (id) => id === "O9")) {
          row.kind = "protocol-visible";
        }
      },
      false
    ),
    // N2: the generic optional-capability condition was added for every scenario; O9 has a condition of its own.
    "not-applicable-copies-the-generic-condition-onto-a-scenario-with-its-own": twin(
      base,
      ["HD-test-2", "O9a-1"],
      (d) => {
        for (const row of allCases(d).filter(({ caseId }) => caseId === O9)) {
          (row.applicability as { condition: { condition: string; coreLine: number } }).condition = {
            condition: "An unsupported optional capability",
            coreLine: 2660,
          };
        }
      },
      false
    ),
    // N3: a pass listed evidence for another claimed role, and none for the role its case belongs to.
    "pass-evidence-covers-another-claimed-role-not-the-one-the-case-binds": twin(
      base,
      visible ? ["HD-report-2"] : ["HD-report-2", "9.4-1"],
      (d) => {
        mustFind(assertionsOf(d, (id) => !id.startsWith("O")).find(isPass), "P, C or D pass").evidenceByRole = [
          { role: "authorization-server", outcome: "tested" },
        ];
      },
      false
    ),
    // N4: a kind the form does not define, invented on both sides.
    "assertion-kind-outside-the-form-vocabulary": twin(
      base,
      visible ? ["HD-report-2", "HD-test-2"] : ["HD-report-2", "HD-test-2", "9.4-1"],
      (d) => {
        const row = mustFind(assertionsOf(d, (id) => !id.startsWith("O")).find(isPass), "P, C or D pass");
        row.kind = "bogus";
        for (const result of allCases(d).filter(({ caseId }) => caseId === row.id)) {
          (result as unknown as { observation: { kind: string } }).observation.kind = "bogus";
        }
      },
      false
    ),
    // N5: the same assertion id twice, and the same scenario id twice.
    "assertion-id-appears-twice": twin(
      base,
      visible ? EVERY_REPORT_RULE : [...EVERY_REPORT_RULE, "9.4-1"],
      (d) => {
        const scenario = mustFind(
          d.section9Scenarios.find(({ assertions }) => assertions.some(isPass)),
          "scenario with a pass"
        );
        scenario.assertions.push(structuredClone(mustFind(scenario.assertions.find(isPass), "pass")));
      },
      false
    ),
    "scenario-id-appears-twice": twin(
      base,
      visible ? EVERY_REPORT_RULE : [...EVERY_REPORT_RULE, "9.4-1", "9.5-1"],
      (d) => {
        d.section9Scenarios.push({ id: "P2", assertions: [] });
      },
      false
    ),
    "duplicate-case-id-hides-a-failing-case": twin(
      base,
      // A broken form fails every rule that reads the report's rows.
      EVERY_REPORT_RULE,
      (d) => {
        const row = mustFind(assertionsOf(d, (id) => !id.startsWith("O")).find(isPass), "P, C or D pass");
        for (const list of [d.clauseCases, ...d.requirements.map(({ cases }) => cases)]) {
          const at = list.findIndex(({ caseId }) => caseId === row.id);
          if (at >= 0) {
            const passing = list[at] as { caseId: string; outcome: string };
            list.push({ ...passing });
            passing.outcome = "fail";
            return;
          }
        }
        throw new Error("The reference report holds no case result for the pass it duplicates.");
      },
      false
    ),
    "reasons-is-not-a-list": twin(
      base,
      ["HD-report-2", "HD-test-2"],
      (d) => {
        (mustFind(assertionsOf(d, (id) => !id.startsWith("O")).find(isPass), "P, C or D pass") as { reasons: unknown }).reasons =
          "open";
      },
      false
    ),
    "verdict-outside-the-report-vocabulary": twin(
      base,
      ["HD-report-2", "HD-test-2"],
      (d) => {
        mustFind(assertionsOf(d, (id) => !id.startsWith("O")).find(unproven), "unproven P, C or D assertion").verdict = "PASS";
      },
      false
    ),
    "processing-assertion-reported-as-passed": twin(
      base,
      ["C7-2", "HD-report-2"],
      (d) => claimPass(mustFind(assertionsOf(d, (id) => id === "C7").find(unproven), "unproven C7 assertion")),
      false
    ),
    "not-applicable-case-reported-as-passed": twin(
      base,
      ["O9a-1", "HD-test-2", "IR-report-2"],
      (d) => {
        for (const assertion of assertionsOf(d, (id) => id.startsWith("O9")).filter(({ id }) => id === O9)) {
          claimPass(assertion);
          assertion.evidenceByRole = assertion.evidenceByRole.map(({ role }) => ({ role, outcome: "tested" }));
        }
      },
      false
    ),
    // Round 5: each value the check takes from the report is held to what the suite's tables say it must be.
    "target-names-a-role-that-is-not-a-core-role": twin(
      base,
      EVERY_REPORT_RULE,
      (d) => {
        (d as unknown as { target: { roles: string[] } }).target.roles.push("administrator");
      },
      false
    ),
    "report-claims-a-role-the-run-does-not": twin(
      base,
      visible ? EVERY_REPORT_RULE : [...EVERY_REPORT_RULE, "9.4-1", "9.5-1"],
      (d) => {
        (d as unknown as { target: { roles: string[] } }).target.roles.push("resource-server");
      },
      false
    ),
    "scenario-the-suite-does-not-define": twin(
      base,
      visible ? EVERY_REPORT_RULE : [...EVERY_REPORT_RULE, "9.4-1", "9.5-1"],
      (d) => {
        d.section9Scenarios.push({ id: "Z9", assertions: [] });
      },
      false
    ),
    "pass-on-an-assertion-the-suite-does-not-define": twin(
      base,
      visible ? ["HD-report-2"] : ["HD-report-2", "9.4-1"],
      (d) => {
        addClientPass(d, "CL-99/P4-invented-case", "P4", ["client", "authorization-server"]);
      },
      false
    ),
    "pass-on-an-assertion-of-a-role-the-report-does-not-claim": twin(
      base,
      visible ? ["IR-report-2"] : ["IR-report-2", "9.4-1", "9.5-1"],
      (d) => {
        // A resource-server case, passed with evidence for the client: the report claims no resource-server role.
        const caseId = mustFind(
          ALL_CASES.find(
            ({ caseId: id, observation }) =>
              section9ScenarioId(id) && caseRole(id) === "resource-server" && (observation?.kind ?? "protocol-visible") === "protocol-visible"
          ),
          "resource-server Section 9 case"
        ).caseId;
        addClientPass(d, caseId, mustFind(section9ScenarioId(caseId), "scenario"), ["client"]);
      },
      false
    ),
    "pass-evidence-names-a-claimed-role-the-assertion-does-not-bind": twin(
      base,
      visible ? ["HD-report-2"] : ["HD-report-2", "9.4-1"],
      (d) => {
        const row = mustFind(
          assertionsOf(d, (id) => !id.startsWith("O")).find((a) => isPass(a) && a.id !== "C2" && caseRole(a.id) === "client"),
          "client-case pass"
        );
        row.evidenceByRole = [
          { role: "client", outcome: "tested" },
          { role: "authorization-server", outcome: "tested" },
        ];
      },
      false
    ),
    "pass-evidence-lists-a-role-twice": twin(
      base,
      visible ? ["HD-report-2"] : ["HD-report-2", "9.4-1"],
      (d) => {
        const row = mustFind(
          assertionsOf(d, (id) => !id.startsWith("O")).find((a) => isPass(a) && caseRole(a.id) === "client"),
          "client-case pass"
        );
        row.evidenceByRole = [...row.evidenceByRole, ...row.evidenceByRole];
      },
      false
    ),
    "review-procedure-reported-as-passed": twin(
      base,
      ["HD-report-2"],
      (d) => {
        const row = mustFind(
          d.section9Scenarios.flatMap(({ assertions }) => assertions).find(({ id }) => id === "P3.owner-disposition-terms"),
          "P3 owner-disposition-terms procedure"
        );
        claimPass(row);
        row.evidenceByRole = [{ role: "authorization-server", outcome: "tested" }];
      },
      false
    ),
    "processing-procedure-passed-under-another-scenario": twin(
      base,
      visible ? EVERY_REPORT_RULE : [...EVERY_REPORT_RULE, "9.4-1"],
      (d) => {
        const from = mustFind(
          d.section9Scenarios.find(({ id }) => id === "C7"),
          "C7 scenario"
        );
        const row = mustFind(
          from.assertions.find(({ id }) => id === "C7.each-supported-profile"),
          "C7 each-supported-profile procedure"
        );
        from.assertions = from.assertions.filter((entry) => entry !== row);
        claimPass(row);
        row.evidenceByRole = row.evidenceByRole.map(({ role }) => ({ role, outcome: "tested" }));
        mustFind(
          d.section9Scenarios.find(({ id }) => id === "P1"),
          "P1 scenario"
        ).assertions.push(row);
      },
      false
    ),
    "not-applicable-case-filed-under-a-scenario-that-takes-the-generic-condition": twin(
      base,
      visible ? EVERY_REPORT_RULE : [...EVERY_REPORT_RULE, "9.5-1"],
      (d) => {
        const from = mustFind(
          d.section9Scenarios.find(({ id }) => id === "O9"),
          "O9 scenario"
        );
        const row = mustFind(
          from.assertions.find(({ id }) => id === O9),
          "O9 case row"
        );
        from.assertions = from.assertions.filter((entry) => entry !== row);
        mustFind(
          d.section9Scenarios.find(({ id }) => id === "O9a"),
          "O9a scenario"
        ).assertions.push(row);
        for (const result of allCases(d).filter(({ caseId }) => caseId === O9)) {
          (result.applicability as { condition: unknown }).condition = {
            condition: "An unsupported optional capability",
            coreLine: 2660,
          };
        }
      },
      false
    ),
    "report-drops-a-claimed-role": twin(
      base,
      visible
        ? ["C2-2", "C2-3", "C8-4", "C8-5", "HD-report-2", "HD-test-2", "IR-report-2", "O9a-1"]
        : ["C2-2", "C2-3", "C8-4", "C8-5", "HD-report-2", "HD-test-2", "IR-report-2", "O9a-1", "9.4-1", "9.5-1"],
      (d) => {
        // The assessor's roles are an input; the report must not claim fewer roles than the run was assessed for.
        (d as unknown as { target: { roles: string[] } }).target.roles = ["authorization-server"];
      },
      false
    ),
    "case-dropped-with-its-row": twin(
      base,
      // The report forgets one registered case entirely: its row and its case entry. The suite's own case list, not the
      // report's, says the row is owed.
      visible ? ["HD-test-1"] : ["HD-test-1", "9.4-1"],
      (d) => {
        const scenario = mustFind(
          d.section9Scenarios.find(({ id }) => id === "C2"),
          "C2 scenario"
        );
        const registered = new Set(ALL_CASES.map(({ caseId }) => caseId));
        const dropped = mustFind(
          [...scenario.assertions].reverse().find(({ id }) => registered.has(id)),
          "registered case row in C2"
        );
        scenario.assertions = scenario.assertions.filter((row) => row !== dropped);
        d.clauseCases = d.clauseCases.filter(({ caseId }) => caseId !== dropped.id);
        for (const requirement of d.requirements) {
          requirement.cases = requirement.cases.filter(({ caseId }) => caseId !== dropped.id);
        }
      },
      false
    ),
    "subcase-dropped": twin(
      base,
      // The shareable report's classification check also sees the scenario lose a classified row.
      visible ? ["HD-test-1"] : ["HD-test-1", "9.4-1"],
      (d) => {
        const scenario = mustFind(
          d.section9Scenarios.find(({ id }) => id === "C2"),
          "C2 scenario"
        );
        scenario.assertions = scenario.assertions.slice(1);
      },
      false
    ),
    ...(visible
      ? {
          // The shareable form carries no applicability evidence, so only the full form can lose it.
          "not-applicable-evidence-deleted": twin(
            base,
            ["HD-test-2", "O9a-1"],
            (d) => {
              for (const row of allCases(d).filter(({ caseId }) => caseId === O9)) {
                const applicability = row.applicability as { evidence?: unknown } | undefined;
                if (applicability) {
                  applicability.evidence = undefined;
                }
              }
            },
            false
          ),
          "report-names-a-disclosure-form-the-suite-does-not-define": twin(
            base,
            EVERY_REPORT_RULE,
            (d) => {
              (d as unknown as { disclosure: string }).disclosure = "private";
            },
            false
          ),
          "adapter-observed-pass-carries-no-deployment": twin(
            base,
            ["HD-report-2"],
            (d) => {
              const row = mustFind(observedPassOutsideC2C8(d), "adapter-observed pass outside C2 and C8");
              row.observation = { kind: "adapter-observed" };
              for (const result of allCases(d).filter(({ caseId }) => caseId === row.id)) {
                (result as unknown as { observation: unknown }).observation = { kind: "adapter-observed" };
              }
            },
            false
          ),
          "case-kind-disagrees-with-the-suites-table": twin(
            base,
            ["HD-report-2"],
            (d) => {
              const row = mustFind(observedPassOutsideC2C8(d), "adapter-observed pass outside C2 and C8");
              row.kind = "protocol-visible";
              row.observation = { kind: "protocol-visible" };
              for (const result of allCases(d).filter(({ caseId }) => caseId === row.id)) {
                (result as unknown as { observation: unknown }).observation = { kind: "protocol-visible" };
              }
            },
            false
          ),
          "assertion-deployment-differs-from-its-case-result": twin(
            base,
            ["HD-report-2"],
            (d) => {
              const row = mustFind(observedPassOutsideC2C8(d), "adapter-observed pass outside C2 and C8");
              (row.observation?.deployment as { adapterId: string }).adapterId = "another-adapter";
            },
            false
          ),
          "observed-stop-names-no-cessation-point": twin(
            base,
            ["C2-2"],
            (d) => {
              editObserved(d, "C2", (deployment) => {
                deployment.cessationPoint = undefined;
              });
            },
            false
          ),
          "observed-stop-records-no-cancellation-time": twin(
            base,
            ["C2-3"],
            (d) => {
              editObserved(d, "C2", (deployment) => {
                deployment.testClock.cancelledAt = undefined;
              });
            },
            false
          ),
          "observed-backup-names-no-recovery-path": twin(
            base,
            ["C8-4"],
            (d) => {
              editObserved(d, "C8", (deployment) => {
                deployment.backups.recoveryPaths = [];
              });
            },
            false
          ),
          "backup-path-unobserved-reported-as-passed": twin(
            base,
            ["C8-5", "HD-report-2"],
            (d) => {
              editObserved(d, "C8", (deployment) => {
                deployment.unverified = ["offsite key escrow"];
              });
            },
            false
          ),
          "observed-pass-names-no-failure-domain": twin(
            base,
            ["HD-report-3"],
            (d) => {
              const observed = mustFind(
                assertionsOf(d, () => true).find((a) => a.verdict === "pass" && a.observation?.deployment),
                "adapter-observed pass with a deployment"
              );
              (observed.observation?.deployment as { failureDomains: string[] }).failureDomains = [];
              for (const result of allCases(d).filter(({ caseId }) => caseId === observed.id)) {
                (result as unknown as { observation: { deployment: { failureDomains: string[] } } }).observation.deployment.failureDomains = [];
              }
            },
            false
          ),
        }
      : {
          "shareable-assertion-carries-an-observation-the-form-omits": twin(
            base,
            ["HD-report-2"],
            (d) => {
              mustFind(observedPassOutsideC2C8(d), "adapter-observed pass outside C2 and C8").observation = {
                deployment: DEPLOYMENT,
              };
            },
            false
          ),
          "assertion-misclassified": twin(
            base,
            ["9.4-1"],
            (d) => {
              const row = mustFind(
                assertionsOf(d, (id) => !id.startsWith("O")).find((a) => a.kind === "adapter-observed"),
                "adapter-observed assertion"
              );
              row.kind = "protocol-visible";
            },
            false
          ),
          "disclosure-assertion-misclassified": twin(
            base,
            // The pass row's case result no longer names the kind its assertion says: the pass is not decided either.
            ["9.5-1", "IR-report-2"],
            (d) => {
              const row = mustFind(
                assertionsOf(d, (id) => id.startsWith("O")).find((a) => a.kind === "adapter-observed"),
                "adapter-observed disclosure assertion"
              );
              row.kind = "protocol-visible";
            },
            false
          ),
        }),
  });
  return { full: faults(full, true), shareable: faults(shareable, false) };
}

// ---------------------------------------------------------------- registry maintainer

function registryTarget(): Target {
  const entry = {
    formatVersion: 1,
    subject: REFERENCE_SUBJECT,
    permission: "https://reference.invalid/permission/summarize",
    id: "reference-summarize",
    version: "1",
    profileDocumentSha256: sha256("reference defining profile"),
    cessationMs: 60_000,
  };
  return {
    conforming: { breaks: [], bytes: json(entry), pinned: true },
    "cessation-over-one-hour": twin(
      entry,
      ["C7-6"],
      (d) => {
        d.cessationMs = 7_200_000;
      },
      true
    ),
  };
}

// ---------------------------------------------------------------- profile publisher (observation files)

const sha = sha256;
const packageRef = sha("companion package alias");

function profile(binding: string) {
  return {
    documentSha256: sha("companion specification"),
    version: "reference-profile-v1",
    binding,
    deploymentSha256: sha("reference deployment manifest"),
    featureInventorySha256: sha("reference feature inventory"),
  };
}

const observation = (clauseId: string, evidence: unknown): Loose => ({
  formatVersion: 1,
  subject: REFERENCE_SUBJECT,
  provenance: "synthetic",
  clauseId,
  applicability: "applicable",
  profile: profile("reference-companion-binding"),
  evidence,
});

function child(name: string) {
  const association = {
    sourceRef: sha(`source ${name}`),
    clientRef: sha("same synthetic client for both grants"),
    resourceRef: sha(`resource ${name}`),
    projectionSha256: sha(`same-named record with distinct fixture data ${name}`),
  };
  const grant = sha(`frozen approved grant ${name}`);
  return {
    approved: {
      ...association,
      captureSha256: sha(`owner-approved grant ${name}`),
      grantSha256: grant,
      localName: "shared-local-name",
    },
    control: {
      ...association,
      captureSha256: sha(`single-grant control ${name}`),
      credentialRef: sha(`single-grant alias ${name}`),
      outcome: "allowed",
    },
    dispatch: {
      ...association,
      captureSha256: sha(`ordinary companion dispatch ${name}`),
      credentialRef: packageRef,
      requestedChild: grant,
      dispatchedChild: grant,
      enforcedGrantSha256: grant,
      outcome: "allowed",
    },
  };
}

function childEvidence() {
  const [first, second] = [child("a"), child("b")] as [ReturnType<typeof child>, ReturnType<typeof child>];
  return {
    package: {
      captureSha256: sha("ordinary companion package issuance"),
      credentialRef: packageRef,
      grantSha256s: [first.approved.grantSha256, second.approved.grantSha256],
    },
    children: [first, second],
  };
}

function readWindow() {
  const first = {
    accessMode: "single_use",
    captureSha256: sha("first token issuance"),
    credentialRef: sha("first token alias"),
    grantSha256: sha("single-use grant"),
    familyRef: sha("refresh family alias"),
    issuedAt: 100,
    expiresAt: 200,
  };
  const successor = {
    ...first,
    captureSha256: sha("same-family successor issuance"),
    credentialRef: sha("successor alias"),
    issuedAt: 150,
    expiresAt: 300,
  };
  const path = (name: string) => {
    const operationSha256 = sha(`read inputs ${name}`);
    const artifactRef = sha(`artifact alias ${name}`);
    const common = { credentialRef: successor.credentialRef, grantSha256: successor.grantSha256, operationSha256 };
    return {
      before: { ...common, artifactRef, captureSha256: sha(`before ${name}`), at: 199, outcome: "allowed" },
      boundary: { ...common, artifactRef, captureSha256: sha(`boundary ${name}`), at: 200, outcome: "denied" },
      control: {
        operationSha256,
        captureSha256: sha(`continuous control ${name}`),
        artifactRef: sha(`continuous artifact alias ${name}`),
        artifactIssuedAt: 190,
        credentialRef: sha(`continuous token alias ${name}`),
        grantSha256: sha("separately approved continuous grant"),
        at: 200,
        accessMode: "continuous",
        validUntil: 300,
        outcome: "allowed",
      },
    };
  };
  return {
    first,
    successor,
    grantExpiresAt: null,
    "live-read": path("live"),
    "cached-read": { ...path("cached"), support: "supported", artifactIssuedAt: 190, artifactExpiresAt: 250 },
    "signed-url": { ...path("signed"), support: "supported", artifactIssuedAt: 190, artifactExpiresAt: 200 },
  };
}

function coreReads() {
  const grantSha256 = sha("frozen grant for both routes");
  const inside = { operationSha256: sha("in-scope field read"), projectionSha256: sha("approved fixture projection") };
  const outside = { operationSha256: sha("read requesting fixture field outside grant") };
  const route = (name: string) => {
    const context = { grantSha256, requestedCore: "0.1", selectedCore: "0.1" };
    return {
      inside: { ...context, ...inside, captureSha256: sha(`${name} inside`), httpStatus: 200 },
      outside: {
        ...context,
        ...outside,
        captureSha256: sha(`${name} outside`),
        httpStatus: 403,
        errorCode: "field_not_granted",
        disclosed: false,
      },
    };
  };
  return { grantSha256, inside, outside, direct: route("direct"), companion: route("companion") };
}

function profileTargets(): Record<string, Target> {
  const childDoc = observation("7.3-11", childEvidence());
  const windowDoc = observation("7.8-2", readWindow());
  const coreDoc = observation("8.17-2", coreReads());
  return {
    "profile-7.3-11": {
      conforming: { breaks: [], bytes: json(childDoc), pinned: true },
      "child-dispatched-under-the-other-grant": twin(
        childDoc,
        ["child-dispatch-2"],
        (d) => {
          const [first, second] = d.evidence.children;
          (second as ReturnType<typeof child>).dispatch.dispatchedChild = (
            first as ReturnType<typeof child>
          ).approved.grantSha256;
        },
        true
      ),
    },
    "profile-7.8-2": {
      conforming: { breaks: [], bytes: json(windowDoc), pinned: true },
      "signed-url-still-allowed-at-the-deadline": twin(
        windowDoc,
        ["signed-url"],
        (d) => {
          d.evidence["signed-url"].boundary.outcome = "allowed";
        },
        true
      ),
    },
    "profile-8.17-2": {
      conforming: { breaks: [], bytes: json(coreDoc), pinned: true },
      "companion-discloses-outside-the-grant": twin(
        coreDoc,
        ["outside-grant-denial"],
        (d) => {
          d.evidence.companion.outside.httpStatus = 200;
        },
        true
      ),
    },
  };
}

/** Every reference target by name, each with its conforming document and its twins. */
export function referenceTargets(): Readonly<Record<string, Target>> {
  const { full, shareable } = reportTargets();
  return {
    "runtime-output": runtimeTarget(),
    "report-full": full,
    "report-shareable": shareable,
    "registry-entry": registryTarget(),
    ...profileTargets(),
  };
}
