// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { createHash } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { URL } from "node:url";
import { GUIDED_ITEMS, matchesGuidedCapability } from "../src/cli/guided-start-catalog.ts";
import { CONTROL_CONTRACT_V1 } from "../src/controls/v1.ts";
import { assertionId } from "../src/harness/runner.ts";
import { buildAssessmentPlan } from "../src/report/plan.ts";
import type { AssertionPlanItem } from "../src/report/result.ts";
import type { RequirementRecord, Role } from "../src/requirements/catalog.ts";
import { SPEC_SOURCE } from "../src/requirements/catalog.ts";
import { PENDING_ERRATA, pendingErratumFor } from "../src/requirements/pending-errata.ts";
import { CORE_RECORDS } from "../src/requirements/records/index.ts";
import { buildStatementList } from "../src/requirements/statements.ts";
import { ALL_CASES, SUITE } from "../src/suite.ts";
import { SUITE_SHA256 } from "../src/suite-identity.ts";
import { registeredFamilyCaseList } from "../src/tests/family-registry.ts";

type ServerTopology = "co-located" | "separated";
type Topology = ServerTopology | "client";
interface ReleaseProfile {
  readonly id: string;
  readonly roles: readonly Role[];
  readonly topology: Topology;
}

const SERVER_ROLES = ["authorization-server", "resource-server"] as const;
const PROFILES = [
  { id: "co-located-as-rs", roles: SERVER_ROLES, topology: "co-located" },
  { id: "separated-as-rs", roles: SERVER_ROLES, topology: "separated" },
  { id: "client", roles: ["client"], topology: "client" },
] as const satisfies readonly ReleaseProfile[];

const LEGACY = new Map(ALL_CASES.map((testCase) => [testCase.caseId, testCase]));
const FAMILY = new Map(
  registeredFamilyCaseList().flatMap((testCase) =>
    testCase.requirements.map((record) => [assertionId(testCase, record), testCase] as const)
  )
);

const COVERAGE_SCOPE =
  "This is a catalog and executable case inventory, not a conformance verdict or evidence of a tested deployment.";
const COVERAGE_LIMITS = [
  "The denominator is the locked Core atomic catalog at level MUST. MUST NOT, SHOULD, MAY, and keyword-free records are not counted here.",
  "Profiles select by role and explicit Core topology conditions. Other conditions stay listed; their applicability depends on the target and evidence.",
  "Stable case means an executable, same-role assertion in the release plan without a declared partial or unjudged scope. It does not certify repeatability, fixture availability, or a target result.",
  "Known incompatible legacy case topologies are excluded. Cases without registered topology remain potential decision paths, not proof that they run against every deployment of that shape.",
  "An eligible case is a stable case for the selected profile and published Core revision. Limited evidence and pending errata do not count as eligible.",
] as const;

const TOPOLOGY_CONDITION = /^(?:For |In |A )?(?:a )?(?<shape>separated|co-located)\b/iu;

function declaredTopology(record: RequirementRecord): ServerTopology | undefined {
  if (record.trigger.kind === "unconditional") {
    return;
  }
  // Only explicit topology preconditions select a profile. A mention of topology is not a gate.
  const shape = TOPOLOGY_CONDITION.exec(record.trigger.condition)?.groups?.shape?.toLowerCase();
  return shape === "separated" || shape === "co-located" ? shape : undefined;
}

function selects(profile: ReleaseProfile, record: RequirementRecord): boolean {
  if (!(record.level === "must" && profile.roles.some((role) => role === record.role))) {
    return false;
  }
  const topology = declaredTopology(record);
  return !(topology && profile.topology !== "client" && topology !== profile.topology);
}

type CaseScope = "stable" | "limited" | "unavailable";
type CoverageStatus = "stable-case" | "limited-case" | "statement-only" | "no-stable-case";
function caseScope(item: AssertionPlanItem, topology: Topology): CaseScope {
  if (item.legacy) {
    const candidate = LEGACY.get(item.legacy.caseId);
    const caseTopology = candidate?.topology;
    if (!candidate || (caseTopology && caseTopology !== `${topology}-deployment`)) {
      return "unavailable";
    }
    return item.legacy.otherRole || item.legacy.partial || item.legacy.gapNote ? "limited" : "stable";
  }
  const family = FAMILY.get(item.caseId);
  if (!family) {
    return "unavailable";
  }
  const { id } = item.requirement;
  if (
    item.hostedClientOnly ||
    family.unjudged?.[id] !== undefined ||
    family.recordNeeds?.[id] !== undefined ||
    family.scopePass ||
    (family.requirements.length > 1 && !family.verdict)
  ) {
    return "limited";
  }
  return "stable";
}

function coverageRow(record: RequirementRecord, topology: Topology, cases: readonly AssertionPlanItem[]) {
  const stableCaseIds: string[] = [];
  const limitedCaseIds: string[] = [];
  for (const item of cases) {
    const scope = caseScope(item, topology);
    if (scope === "stable") {
      stableCaseIds.push(item.caseId);
    } else if (scope === "limited") {
      limitedCaseIds.push(item.caseId);
    }
  }
  const statementOnly = record.evidenceMethod === "signed-statement";
  let status: CoverageStatus = "no-stable-case";
  if (statementOnly) {
    status = "statement-only";
  } else if (stableCaseIds.length) {
    status = "stable-case";
  } else if (limitedCaseIds.length) {
    status = "limited-case";
  }
  return {
    id: record.id,
    role: record.role,
    coreLine: record.coreLine,
    coreText: record.text,
    condition: record.trigger.kind === "unconditional" ? null : record.trigger,
    evidenceMethod: record.evidenceMethod,
    status,
    hasStableCase: status === "stable-case",
    hasEligibleCase: status === "stable-case" && !pendingErratumFor(record.id),
    stableCaseIds,
    limitedCaseIds,
  };
}

function coverageTotals(records: readonly ReturnType<typeof coverageRow>[]) {
  const withStableCase = records.filter(({ hasStableCase }) => hasStableCase).length;
  return {
    selectedMust: records.length,
    withStableCase,
    withEligibleCase: records.filter(({ hasEligibleCase }) => hasEligibleCase).length,
    withoutStableCase: records.length - withStableCase,
    statementOnly: records.filter(({ status }) => status === "statement-only").length,
    limitedCaseOnly: records.filter(({ status }) => status === "limited-case").length,
    noStableOrLimitedCase: records.filter(({ status }) => status === "no-stable-case").length,
  };
}

function profileCoverage(profile: ReleaseProfile) {
  const { entries } = buildAssessmentPlan({ roles: profile.roles });
  const records = entries
    .filter(({ record }) => selects(profile, record))
    .map((entry) => coverageRow(entry.record, profile.topology, entry.kind === "cases" ? entry.cases : []));
  return {
    ...profile,
    totals: coverageTotals(records),
    byRole: profile.roles.map((role) => ({
      role,
      ...coverageTotals(records.filter((record) => record.role === role)),
    })),
    records,
  };
}

const cell = (value: string): string => value.replace(/\r?\n/gu, " ").replace(/\|/gu, "\\|");
const codes = (values: readonly string[]): string => values.map((value) => `\`${cell(value)}\``).join("<br>") || "—";
const document = (lines: readonly string[]): string => `${lines.join("\n")}\n`;
const VERSION = `${SUITE.name} ${SUITE.version} · ${SPEC_SOURCE.document} ${SPEC_SOURCE.version}`;

function coverageMarkdown(
  profiles: readonly ReturnType<typeof profileCoverage>[],
  warnings: ReturnType<typeof pendingWarnings>
): string {
  return document([
    "# Release coverage",
    "",
    VERSION,
    "",
    COVERAGE_SCOPE,
    "",
    ...COVERAGE_LIMITS.map((limit) => `- ${limit}`),
    "",
    "| Profile | Selected MUST | With stable case | Without stable case | Statement only | Limited case only | No stable or limited case |",
    "| --- | ---: | ---: | ---: | ---: | ---: | ---: |",
    ...profiles.map(
      ({ id, totals }) =>
        `| ${id} | ${totals.selectedMust} | ${totals.withStableCase} | ${totals.withoutStableCase} | ${totals.statementOnly} | ${totals.limitedCaseOnly} | ${totals.noStableOrLimitedCase} |`
    ),
    "",
    "A record may appear in more than one profile. Do not add profile denominators to count unique Core duties.",
    "",
    ...profiles.flatMap(({ id, roles, topology, byRole, records }) => [
      `## ${id}`,
      "",
      `Roles: ${roles.join(", ")}. Deployment shape: ${topology}.`,
      "",
      "| Role | Selected MUST | With stable case | Without stable case |",
      "| --- | ---: | ---: | ---: |",
      ...byRole.map(
        ({ role, selectedMust, withStableCase, withoutStableCase }) =>
          `| ${role} | ${selectedMust} | ${withStableCase} | ${withoutStableCase} |`
      ),
      "",
      "| Core record | Role | Core line | Core text | Condition | Coverage | Eligible case | Stable case IDs | Limited case IDs |",
      "| --- | --- | ---: | --- | --- | --- | --- | --- | --- |",
      ...records.map(
        ({
          id: recordId,
          role,
          coreLine,
          coreText,
          condition,
          status,
          hasEligibleCase,
          stableCaseIds,
          limitedCaseIds,
        }) =>
          `| \`${recordId}\` | ${role} | ${coreLine} | ${cell(coreText)} | ${cell(condition?.condition ?? "Unconditional")} | ${status} | ${hasEligibleCase ? "Yes" : "No"} | ${codes(stableCaseIds)} | ${codes(limitedCaseIds)} |`
      ),
      "",
    ]),
    "## Checks depending on unpublished Core",
    "",
    ...warnings.map(
      ({ recordId, coreLine, issue, issueLink }) =>
        `- Warning — \`${cell(recordId)}\` (Core line ${coreLine}); programme issue: ${issueLink ? `<${issueLink}>` : `\`${cell(issue)}\``}.`
    ),
    ...(warnings.length === 0 ? ["No pending errata are recorded for this release."] : []),
  ]);
}

const CONTROL_LIST_VERSION = CONTROL_CONTRACT_V1.id;
interface ControlOperationRow {
  readonly audience: string;
  readonly availability: string;
  readonly inputs: readonly string[];
  readonly name: string;
  readonly observed: readonly string[];
  readonly testerStep: string;
}

function explicitIssueLink(issue: string): string | null {
  try {
    const url = new URL(issue);
    return url.protocol === "https:" && !url.username && !url.password ? url.href : null;
  } catch {
    // A programme may record an issue key rather than a URL. Do not invent a tracker.
    return null;
  }
}

function pendingWarnings() {
  return PENDING_ERRATA.map(({ recordId, issue, citation }) => ({
    recordId,
    verdict: "Warning" as const,
    coreLine: citation.coreLine,
    issue,
    issueLink: explicitIssueLink(issue),
  }));
}

/** The one statement list the suite generates (requirements/statements.ts); this bundle only presents it. */
function statementList() {
  const list = buildStatementList(SUITE.version);
  const roles = new Map(CORE_RECORDS.map(({ id, role }) => [id, role] as const));
  return {
    listDigest: list.listDigest,
    records: list.statements.map(({ recordId, coreLine, coreText, statement }) => ({
      id: recordId,
      role: roles.get(recordId) ?? "",
      coreLine,
      coreText,
      statement,
      status: null,
      evidenceLink: null,
    })),
  };
}

function statementsMarkdown({ listDigest, records }: ReturnType<typeof statementList>): string {
  return document([
    "# Statement list",
    "",
    VERSION,
    "",
    `List digest: \`${listDigest}\``,
    "",
    "These duties are settled by a signed statement, not by an exchange the suite can observe. Fill in the status and, where applicable, an evidence link for the reviewed release. A filled row is not a Pass.",
    "",
    "The suite generates this list with `pdpp-conformance statement-list`; an answer file for `--statements` must carry the digest above.",
    "",
    "| Core record | Role | Core line | Core text | Status | Evidence link |",
    "| --- | --- | ---: | --- | --- | --- |",
    ...records.map(
      ({ id, role, coreLine, coreText }) => `| \`${id}\` | ${role} | ${coreLine} | ${cell(coreText)} |  |  |`
    ),
  ]);
}

function controlsMarkdown(controls: {
  readonly id: string;
  readonly operations: readonly ControlOperationRow[];
}): string {
  return document([
    "# Control list version",
    "",
    VERSION,
    "",
    `Expected control list: \`${controls.id}\`.`,
    "",
    "Each operation is a binding or a documented tester step. A missing operation or input is reported as Not run guidance, never as a product Fail.",
    "",
    "| Operation | Audience | Inputs | Observed | Tester step |",
    "| --- | --- | --- | --- | --- |",
    ...controls.operations.map(
      ({ name, audience, availability, inputs, observed, testerStep }) =>
        `| \`${name}\` | ${audience} | ${codes(inputs)} | ${codes(observed)} | ${cell(testerStep)} (${availability}) |`
    ),
  ]);
}

function capabilityItems() {
  return GUIDED_ITEMS.flatMap(([id, capability]) => {
    const records = CORE_RECORDS.filter(
      (record) => capability.roles.some((role) => role === record.role) && matchesGuidedCapability(capability, record)
    ).map(({ id, role, coreLine }) => ({ id, role, coreLine }));
    return records.length ? [{ id, question: capability.question, citations: capability.citations, records }] : [];
  });
}

/** Records that depend on an optional capability the guided questions do not offer to deselect. Listed, never dropped. */
function unguidedCapabilityRecords(items: ReturnType<typeof capabilityItems>) {
  const guided = new Set(items.flatMap(({ records }) => records.map(({ id }) => id)));
  return CORE_RECORDS.filter(({ id, trigger }) => trigger.kind === "optional-capability" && !guided.has(id)).map(
    ({ id, role, coreLine, trigger }) => ({
      id,
      role,
      coreLine,
      capability: trigger.kind === "optional-capability" ? trigger.capability : "",
    })
  );
}

function capabilitiesMarkdown(
  items: ReturnType<typeof capabilityItems>,
  unguided: ReturnType<typeof unguidedCapabilityRecords>
): string {
  return document([
    "# Optional capability items",
    "",
    VERSION,
    "",
    "A No answer narrows scheduling only. It is not a product verdict or evidence that a Core condition is absent.",
    "",
    "| PICS item | Core lines | Question | Records a No answer deselects |",
    "| --- | --- | --- | --- |",
    ...items.map(
      ({ id, citations, question, records }) =>
        `| \`${id}\` | ${citations.map(({ line }) => line).join(", ")} | ${cell(question)} | ${codes(records.map(({ id }) => id))} |`
    ),
    "",
    "## Optional capabilities with no PICS question",
    "",
    "These records depend on an optional capability, and no question above deselects them.",
    "",
    "| Core record | Role | Core line | Capability |",
    "| --- | --- | ---: | --- |",
    ...unguided.map(
      ({ id, role, coreLine, capability }) => `| \`${id}\` | ${role} | ${coreLine} | \`${cell(capability)}\` |`
    ),
  ]);
}

const CHALLENGE_FIELDS = [
  { id: "recordId", label: "Core record ID" },
  { id: "testId", label: "Test identifier" },
  { id: "coreLine", label: "Core line" },
  { id: "coreText", label: "Core text" },
  { id: "observedRequest", label: "Observed request (redacted)" },
  { id: "observedResponse", label: "Observed response (redacted)" },
  { id: "whyTestMisreadsCore", label: "Why the test misreads Core" },
  { id: "proposedFix", label: "Proposed fix" },
  { id: "suiteRelease", label: "Exact suite release" },
  { id: "productVersion", label: "Product name and version" },
] as const;

const CHALLENGE = document([
  "# Challenge a conformance test",
  "",
  VERSION,
  "",
  "File a challenge when a test misstates Core or reaches the wrong result for the behaviour it checks. Missing coverage is an enhancement issue, not a challenge.",
  "",
  "Remove credentials and personal data before attaching observations.",
  "",
  ...CHALLENGE_FIELDS.map(({ label }) => `- **${label}:**`),
  "",
  "An accepted challenge excludes the test for everyone and ships a new release. The target is resolution within two weeks.",
]);

function releaseCoverage() {
  return {
    schemaVersion: 1,
    suite: { ...SUITE, sha256: SUITE_SHA256 },
    spec: SPEC_SOURCE,
    scope: COVERAGE_SCOPE,
    limits: COVERAGE_LIMITS,
    profiles: PROFILES.map(profileCoverage),
    warnings: pendingWarnings(),
  };
}

export type ReleaseCoverage = ReturnType<typeof releaseCoverage>;

const json = (value: unknown): string => `${JSON.stringify(value, null, 2)}\n`;

export function renderReleaseArtifacts() {
  const coverage = releaseCoverage();
  const statements = statementList();
  const capabilities = capabilityItems();
  const unguided = unguidedCapabilityRecords(capabilities);
  const controls = {
    schemaVersion: 1,
    id: CONTROL_LIST_VERSION,
    operations: Object.entries(CONTROL_CONTRACT_V1.operations).map(([name, operation]) => ({
      name,
      audience: operation.audience,
      availability: operation.availability,
      inputs: [...operation.inputs].map(String),
      observed: [...operation.observed].map(String),
      testerStep: operation.testerStep,
    })),
  };
  const artifacts = {
    "coverage.md": coverageMarkdown(coverage.profiles, coverage.warnings),
    "coverage.json": json(coverage),
    "statements.md": statementsMarkdown(statements),
    "statements.json": json({ schemaVersion: 1, listDigest: statements.listDigest, records: statements.records }),
    "capability-items.md": capabilitiesMarkdown(capabilities, unguided),
    "capability-items.json": json({ schemaVersion: 1, items: capabilities, unguided }),
    "controls.md": controlsMarkdown(controls),
    "controls.json": json(controls),
    "CHALLENGE.md": CHALLENGE,
    "challenge.json": json({ schemaVersion: 1, fields: CHALLENGE_FIELDS.map((field) => ({ ...field, value: null })) }),
  };
  return {
    ...artifacts,
    "manifest.json": json({
      schemaVersion: 1,
      suite: coverage.suite,
      spec: coverage.spec,
      files: Object.fromEntries(
        Object.entries(artifacts).map(
          ([name, content]) => [name, { sha256: createHash("sha256").update(content).digest("hex") }] as const
        )
      ),
    }),
  };
}

/** Write catalog-only files. A gated stage must be a new local directory. */
export function writeReleaseArtifacts(output: string, { exclusive = false } = {}): void {
  const artifacts = renderReleaseArtifacts();
  mkdirSync(output, { recursive: !exclusive });
  for (const [name, artifact] of Object.entries(artifacts)) {
    writeFileSync(join(output, name), artifact, { encoding: "utf8", flag: exclusive ? "wx" : "w" });
  }
}

if (import.meta.main) {
  const [output, ...extra] = process.argv.slice(2);
  if (!output?.trim() || output.startsWith("-") || extra.length) {
    console.error(
      "Usage: node --import tsx packages/conformance-suite/scripts/release-artifacts.ts <output-directory>"
    );
    process.exitCode = 2;
  } else {
    writeReleaseArtifacts(output);
  }
}
