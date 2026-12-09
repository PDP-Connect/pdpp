// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { assertionId } from "../src/harness/runner.ts";
import { buildAssessmentPlan } from "../src/report/plan.ts";
import type { AssertionPlanItem } from "../src/report/result.ts";
import type { RequirementRecord, Role } from "../src/requirements/catalog.ts";
import { SPEC_SOURCE } from "../src/requirements/catalog.ts";
import { CORE_RECORDS } from "../src/requirements/records/index.ts";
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
    family.targetInputs?.[id] !== undefined ||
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
    stableCaseIds,
    limitedCaseIds,
  };
}

function coverageTotals(records: readonly ReturnType<typeof coverageRow>[]) {
  const withStableCase = records.filter(({ hasStableCase }) => hasStableCase).length;
  return {
    selectedMust: records.length,
    withStableCase,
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

function coverageMarkdown(profiles: readonly ReturnType<typeof profileCoverage>[]): string {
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
      "| Core record | Role | Core line | Core text | Condition | Coverage | Stable case IDs | Limited case IDs |",
      "| --- | --- | ---: | --- | --- | --- | --- | --- |",
      ...records.map(
        ({ id: recordId, role, coreLine, coreText, condition, status, stableCaseIds, limitedCaseIds }) =>
          `| \`${recordId}\` | ${role} | ${coreLine} | ${cell(coreText)} | ${cell(condition?.condition ?? "Unconditional")} | ${status} | ${codes(stableCaseIds)} | ${codes(limitedCaseIds)} |`
      ),
      "",
    ]),
  ]);
}

function statementsMarkdown(): string {
  return document([
    "# Signed-statement-only duties",
    "",
    VERSION,
    "",
    "These Core records require a signed statement, not an exchange. Fill in the status and link to the signed evidence for the exact version assessed. A filled row is not a Pass.",
    "",
    "| Core record | Role | Core line | Core text | Status | Evidence link |",
    "| --- | --- | ---: | --- | --- | --- |",
    ...CORE_RECORDS.filter(({ evidenceMethod }) => evidenceMethod === "signed-statement").map(
      ({ id, role, coreLine, text }) => `| \`${id}\` | ${role} | ${coreLine} | ${cell(text)} |  |  |`
    ),
  ]);
}

function capabilitiesMarkdown(): string {
  return document([
    "# Optional capability items",
    "",
    VERSION,
    "",
    "A capability declaration alone does not excuse a duty. A Not applicable decision needs evidence that the cited Core condition is absent. Other Core conditions remain in the coverage inventory.",
    "",
    "| Core record | Role | Core line | Level | Capability | Condition | Condition Core line | Core text |",
    "| --- | --- | ---: | --- | --- | --- | ---: | --- |",
    ...CORE_RECORDS.flatMap(({ id, role, coreLine, level, text, trigger }) =>
      trigger.kind === "optional-capability"
        ? [
            `| \`${id}\` | ${role} | ${coreLine} | ${level} | ${cell(trigger.capability)} | ${cell(trigger.condition)} | ${trigger.coreLine} | ${cell(text)} |`,
          ]
        : []
    ),
  ]);
}

type Control = readonly [name: string, operations: readonly string[], ps: string, dc: string, uu: string];
// Release controls v1 (not Core protocol methods). Counts are supplied planning figures, not computed coverage.
const CONTROLS: readonly Control[] = [
  [
    "deployment",
    [
      "boot(): Target",
      "reset(): void",
      "teardown(): void",
      "describe(): {roles, topology, testOrProduction, components[], entryPoints[]}",
      "pixit(): {quota?, grantLifetime?, tokenLifetime?, cursorRetention?, historyRetention?}",
    ],
    "4 / 4",
    "3 / 3",
    "3 / 3",
  ],
  [
    "clients",
    [
      "registerPublic(meta): ClientId",
      "registerConfidential(meta, authMethod): {clientId, secret|key}",
      "hostClientIdUrl(kind: valid|malformed|policyDenied): URL",
      "setOperatorTrust(clientId, names, trust)",
    ],
    "43 / 41",
    "28 / 28",
    "0 / 0",
  ],
  [
    "identities",
    ["newOwner(): {ownerToken, subject}", "ownerSession(owner): Cookie", "privateSubjectId(owner, client): string"],
    "13 / 8",
    "11 / 7",
    "0 / 0",
  ],
  [
    "declare",
    [
      "publish(declaration): void",
      "revise(declaration): void",
      "currentDeclaration(sourceId): Declaration",
      "setEligibility(owner, source, stream?, accepted: boolean)",
    ],
    "117 / 106",
    "60 / 45",
    "0 / 0",
  ],
  [
    "seed",
    [
      "putRecords(owner, stream, records[]): void",
      "deleteRecords(owner, stream, keys[]): void",
      "putBlob(owner, bytes): BlobRef",
    ],
    "89 / 71",
    "71 / 54",
    "0 / 0",
  ],
  [
    "owner-review",
    [
      "render(pending): {html, screenshot}",
      "approve(pending, choices?)",
      "deny(pending, reason?)",
      "narrow(pending, streams?, fields?, instances?) [optional: Core 1250]",
      "setExpiry(pending, at) [optional: Core 1280]",
      "electIdentifierDisclosure(pending)",
    ],
    "83 / 72",
    "35 / 25",
    "0 / 0",
  ],
  [
    "lifecycle",
    [
      "endGrant(grant, disposition: keep|delete)",
      "electErasure(grant)",
      "narrowGrant(grant, ...)",
      "disableToken(token)",
      "renderOwnerView(grant): {html, screenshot}",
    ],
    "195 / 21",
    "21 / 21",
    "0 / 0",
  ],
  ["clock", ["advance(seconds)"], "195 / 14", "194 / 16", "0 / 0"],
  [
    "restart",
    ["restart(): void (stop and start with persisted state)", "restoreBackup(point): void [optional]"],
    "193 / 20",
    "191 / 20",
    "1 / 0",
  ],
  [
    "peers",
    [
      "useAuthorizationServer(url)",
      "useIssuer(url)",
      "useUpstreamPlatform(url)",
      "useCompanionRs(url)",
      "useDeclarationHost(url)",
    ],
    "2 / 1",
    "32 / 18",
    "0 / 0",
  ],
  [
    "app-driver",
    [
      "authorize()",
      "read()",
      "sync()",
      "refresh()",
      "disconnect(disposition)",
      "redeliver()",
      "surfaced(): {screens[], export}",
    ],
    "0 / 0",
    "0 / 0",
    "6 / 5",
  ],
];

function controlsMarkdown(): string {
  return document([
    "# Test controls v1",
    "",
    VERSION,
    "",
    "Every listed operation can be provided as a binding or tester step. These are fixture controls, not public protocol requirements.",
    "PS, DC and UU identify the control-list v1 planning columns. The supplied need / alone figures are design estimates, not verified coverage; the case registry does not supply these counts.",
    "",
    "| Control | Operations | PS need / alone | DC need / alone | UU need / alone |",
    "| --- | --- | ---: | ---: | ---: |",
    ...CONTROLS.map(
      ([name, operations, ps, dc, uu]) =>
        `| \`${name}\` | ${operations.map((operation) => `\`${cell(operation)}\` (binding or tester step)`).join("<br>")} | ${ps} | ${dc} | ${uu} |`
    ),
  ]);
}

const CHALLENGE = document([
  "# Challenge a conformance test",
  "",
  "File a challenge when a test misstates Core or reaches the wrong result for the behaviour it checks. Missing coverage is an enhancement issue, not a challenge.",
  "",
  "- **Core version and line:**",
  "- **Test identifier:**",
  "- **Exact suite release:**",
  "- **Product name and version:**",
  "- **Explanation of the correct behaviour:**",
  "- **Logs:** Attach only relevant, redacted logs. Remove credentials and personal data.",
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
  };
}

export type ReleaseCoverage = ReturnType<typeof releaseCoverage>;

function writeReleaseArtifacts(output: string): void {
  const coverage = releaseCoverage();
  const artifacts = {
    "coverage.md": coverageMarkdown(coverage.profiles),
    "coverage.json": `${JSON.stringify(coverage, null, 2)}\n`,
    "statements.md": statementsMarkdown(),
    "capability-items.md": capabilitiesMarkdown(),
    "controls.md": controlsMarkdown(),
    "CHALLENGE.md": CHALLENGE,
  };
  mkdirSync(output, { recursive: true });
  for (const [name, artifact] of Object.entries(artifacts)) {
    writeFileSync(join(output, name), artifact, "utf8");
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
