// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Report-honesty properties.
//
// Protected risk: a partial run that reads, or scripts, as a complete pass.
// This is the failure mode that would make the suite dangerous rather than
// merely incomplete — a published submission showing "0 failures" against 30%
// coverage, consumed by a reviewer or a CI gate as if it were conformance.
//
// The plausible defect each case catches is a real one-line regression: folding
// `unsupported` into the pass count, dropping requirements with no case from the
// denominator, or returning exit 0 whenever `failedRequirements` is empty.
//
// A cheaper test is insufficient because these are properties of the ASSEMBLED
// report and the process exit code, not of any single function: the denominator
// bug in particular only appears once the catalogue and the case list disagree.

import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import type { TargetAdapter } from "../src/harness/adapter.ts";
import { createPdppClientUnderTest } from "../src/harness/client-adapter.ts";
import { renderMarkdown } from "../src/report/markdown.ts";
import { profileClaimReceipt } from "../src/report/profile-scope.ts";
import type { RequirementsReport } from "../src/report/requirements.ts";
import type { CaseResult, ConformanceReport } from "../src/report/result.ts";
import { assertCaseScope, buildReport, exitCodeFor, testedCount } from "../src/report/result.ts";
import { reason } from "../src/report/verdict.ts";
import { REQUIREMENTS, SPEC_SOURCE } from "../src/requirements/catalog.ts";
import { evidenceGapNote } from "../src/requirements/evidence-plans.ts";
import { CLAUSE_MATRIX } from "../src/requirements/matrix.ts";
import { ALL_CASES, coveredRequirementIds, runSuite } from "../src/suite.ts";
import { SUITE_SHA256 } from "../src/suite-identity.ts";
import { SelfTestAdapter } from "../src/targets/self-test-adapter.ts";

import { SENTINELS } from "./fixtures/report-publication-target.ts";
import { legacyDetail, legacyOutcomeName } from "./legacy-outcome-kit.ts";

const execFileAsync = promisify(execFile);

/** Every requirement a run left undecided: Inconclusive, Not run, Error or Uncovered. */
const undecidedRequirements = (summary: ConformanceReport["summary"]): readonly string[] => [
  ...summary.inconclusiveRequirements,
  ...summary.notRunRequirements,
  ...summary.errorRequirements,
  ...summary.uncoveredRequirements,
];
const here = path.dirname(fileURLToPath(import.meta.url));

const REVIEW_SCOPE_MISMATCH = /does not match/u;
const REVIEW_SCOPE_ROLE = /a claimed role/u;
const REVIEW_MISSING_OUTCOME = /explicit outcome/u;
const REVIEW_ARTIFACT_DIGEST = /different SHA-256/u;
const REVIEW_ARTIFACT_OUTSIDE = /regular file under/u;
const REPORT_RUN_MISMATCH = /identify different runs/u;
const REPORT_MANIFEST_MISMATCH = /does not match the deployment and adapter fixture manifests/u;
const EXTRA_BASELINE_SECTION = /unexpected sections: obsoleteSection/u;
const MISSING_BASELINE_SECTION = /missing sections: cases/u;
const CHANGED_CASE_OUTCOME = /expected sentinel, got /u;
const MISSING_ROLES = /at least one known PDPP Core role/u;

describe("the report cannot present a partial run as complete", () => {
  it("runs a client fixture for its claimed role and never executes cases for an unclaimed server role", async () => {
    const clientCase = ALL_CASES.find((candidate) => candidate.clauseId === "5.4-5");
    assert.ok(clientCase);
    const client = await createPdppClientUnderTest([]);
    const adapter: TargetAdapter = {
      baseUrl: client.fixture.url,
      targetId: "client-fixture",
      targetVersion: "1",
      roles: ["client"],
      clientUnderTest: client,
      capabilities: new SelfTestAdapter().capabilities,
      setup: () => Promise.resolve({ streams: [] }),
      teardown: client.fixture.close,
      ownerToken: () => Promise.resolve(null),
      issueGrant: () => Promise.resolve(null),
      revokeGrant: () => Promise.reject(new Error("The client target cannot revoke a grant.")),
    };
    let serverCaseRan = false;
    const report = await runSuite(
      adapter,
      [
        clientCase,
        {
          caseId: "RS-1/outside-scope",
          requirementId: "RS-1",
          assertion: "The resource server role was never claimed.",
          run() {
            serverCaseRan = true;
            return Promise.reject(new Error("The server case ran against a client."));
          },
        },
      ],
      {
        createClientTarget: async () => {
          const fresh = await createPdppClientUnderTest();
          return { ...adapter, clientUnderTest: fresh, teardown: fresh.fixture.close };
        },
      }
    );
    assert.equal(serverCaseRan, false);
    assert.equal(legacyOutcomeName(report.clauseCases.find((c) => c.caseId === clientCase.caseId)?.outcome), "pass");
    assert.equal(report.governanceReview.targetIdentity, "unpinned");
    await assert.rejects(runSuite({ ...adapter, roles: [] }, []), MISSING_ROLES);
  });

  it("scopes review evidence to verified artifacts and keeps findings out of executable coverage", (t) => {
    const scratch = mkdtempSync(path.join(tmpdir(), "pdpp-review-"));
    t.after(() => rmSync(scratch, { recursive: true, force: true }));
    const directory = path.join(scratch, "review");
    const parentArtifact = path.join(scratch, "outside.txt");
    const contents = "private capture fixture";
    writeFileSync(parentArtifact, contents);
    const target = {
      id: "t",
      version: "0",
      baseUrl: "http://127.0.0.1:1",
      reviewIdentity: {
        deploymentSha256: createHash("sha256").update("synthetic deployment").digest("hex"),
        adapterFixtureSha256: createHash("sha256").update("synthetic adapter and fixture").digest("hex"),
      },
      roles: ["authorization-server"] as const,
    };
    const artifact = {
      path: "consent.txt",
      description: "Review capture",
      sha256: createHash("sha256").update(contents).digest("hex"),
    };
    const packet = {
      clauseId: "7.18-29",
      role: "authorization-server",
      target,
      specSha256: SPEC_SOURCE.sha256,
      suiteSha256: SUITE_SHA256,
      claim: "The review describes client duties without asserting remote deletion. <img src=hidden> |",
      evidenceFiles: [artifact],
      reviewedBy: "reviewer",
      reviewedOn: "2026-09-18",
      outcome: "pass",
    };
    const build = (candidate: unknown, cases: readonly CaseResult[] = []) =>
      buildReport({
        suite: { name: "t", version: "0" },
        target,
        run: { startedAt: "", finishedAt: "", timestampsFixed: true },
        cases,
        reviewEvidence: { directory, packets: [candidate] },
      });

    mkdirSync(directory);
    const artifactPath = path.join(directory, artifact.path);
    writeFileSync(artifactPath, contents);
    const report = build(packet);
    assert.equal(report.reviewEvidence.length, 1);
    assert.ok(report.summary.incompleteMustClauses.some(({ clauseId }) => clauseId === "7.18-29"));
    assert.ok(undecidedRequirements(report.summary).includes("AS-43"));
    assert.equal(testedCount(report.coverage[0] as never), 0);
    assert.equal(report.evidenceReadiness[0]?.reviewed, 1);
    assert.equal(exitCodeFor(report), 2);
    assert.equal(exitCodeFor(build({ ...packet, outcome: "fail" })), 1);
    const executableGap = build({ ...packet, clauseId: "6.0-1" });
    assert.equal(legacyOutcomeName(executableGap.reviewEvidence[0]?.outcome), "pass");
    assert.equal(executableGap.evidenceReadiness[0]?.reviewed, 0);
    assert.ok(executableGap.summary.incompleteMustClauses.some(({ clauseId }) => clauseId === "6.0-1"));
    assert.equal(exitCodeFor(executableGap), 2);
    const mixedGap = build({ ...packet, clauseId: "6.6-3" });
    assert.equal(legacyOutcomeName(mixedGap.reviewEvidence[0]?.outcome), "pass");
    assert.equal(mixedGap.evidenceReadiness[0]?.reviewed, 0);
    assert.ok(mixedGap.summary.incompleteMustClauses.some(({ clauseId }) => clauseId === "6.6-3"));
    assert.equal(exitCodeFor(mixedGap), 2);
    const observation = {
      requirementId: "AS-7",
      caseId: "AS-7/custom-purpose-description-on-owner-review",
      assertion: "Observed the displayed description.",
      outcome: "pass",
    } as const;
    const finding = { ...packet, clauseId: "6.6-3", claim: "Reviewed the meaning of the displayed purpose." };
    const withoutFinding = build({ ...finding, outcome: "pending" }, [observation]);
    const combined = build(finding, [observation]);
    assert.deepEqual(combined.coverage, withoutFinding.coverage);
    // The review closes only the review slot of the mixed clause. Once the executable observation
    // also passes, 6.6-3 has no open slot; without the finding it stays Not verified.
    assert.ok(withoutFinding.summary.incompleteMustClauses.some(({ clauseId }) => clauseId === "6.6-3"));
    assert.ok(!combined.summary.incompleteMustClauses.some(({ clauseId }) => clauseId === "6.6-3"));
    assert.equal(withoutFinding.evidenceReadiness[0]?.reviewed, 0);
    assert.equal(combined.evidenceReadiness[0]?.reviewed, 0);
    assert.equal(combined.evidenceReadiness[0]?.tested, (withoutFinding.evidenceReadiness[0]?.tested ?? 0) + 1);
    assert.equal(exitCodeFor(combined), 2);
    assert.equal(
      build(finding, [
        { ...observation, outcome: "not-run", reason: reason.fixture("observation", "The case could not run.") },
      ]).evidenceReadiness[0]?.reviewed,
      0
    );
    assert.equal(exitCodeFor(build(finding, [{ ...observation, outcome: "fail" }])), 1);
    const markdown = renderMarkdown(report);
    assert.ok(markdown.includes("The governance review uses these findings."));
    assert.ok(
      markdown.includes(
        "The review describes client duties without asserting remote deletion. &lt;img src=hidden&gt; \\|"
      ),
      "The review claim is displayed in full, escaped, with its trailing pipe."
    );
    assert.ok(!(markdown.includes(contents) || JSON.stringify(report).includes(contents)));
    assert.throws(() => build({ ...packet, target: { ...target, version: "later" } }), REVIEW_SCOPE_MISMATCH);
    assert.throws(() => build({ ...packet, specSha256: "changed" }), REVIEW_SCOPE_MISMATCH);
    assert.throws(() => build({ ...packet, suiteSha256: "0".repeat(64) }), REVIEW_SCOPE_MISMATCH);
    assert.throws(() => build({ ...packet, clauseId: "6.7-5" }), REVIEW_SCOPE_ROLE);
    assert.throws(() => build({ ...packet, clauseId: "6.8-5" }), REVIEW_SCOPE_ROLE);
    assert.throws(() => build({ ...packet, role: "client" }), REVIEW_SCOPE_ROLE);
    assert.throws(() => build({ ...packet, outcome: "evidenced" }), REVIEW_MISSING_OUTCOME);

    writeFileSync(artifactPath, "different bytes");
    assert.throws(() => build(packet), REVIEW_ARTIFACT_DIGEST);
    symlinkSync(parentArtifact, path.join(directory, "symlink.txt"));
    assert.throws(
      () => build({ ...packet, evidenceFiles: [{ ...artifact, path: "symlink.txt" }] }),
      REVIEW_ARTIFACT_OUTSIDE
    );
  });
  it("names a gap for every client-capture MUST clause that no case exercises", () => {
    const clientCaptureMusts = CLAUSE_MATRIX.filter(
      (clause) => clause.level === "must" && clause.observable === "client-capture"
    );
    const uncovered = clientCaptureMusts.filter((clause) => clause.caseIds.length === 0);
    assert.ok(clientCaptureMusts.length > 0);
    for (const clause of uncovered) {
      assert.ok(evidenceGapNote(clause)?.trim(), `Uncovered client-capture MUST ${clause.clauseId} has no gap note.`);
    }
  });

  it("keeps the full Section 9 catalogue as the denominator, not the executed cases", async () => {
    const report = await runSuite(new SelfTestAdapter());

    // Every catalogue requirement for a scoped role appears in the report, so a
    // requirement with no case is visible as not-tested rather than absent.
    const scoped = new Set(report.target.roles);
    const expected = REQUIREMENTS.filter((r) => scoped.has(r.role)).map((r) => r.id);
    const actual = report.requirements.map((r) => r.requirement.id);
    assert.deepEqual(
      [...actual].sort((x, y) => x.localeCompare(y)),
      [...expected].sort((x, y) => x.localeCompare(y)),
      "The report's requirement list must be the catalogue filtered to scoped roles."
    );

    // The suite does not cover everything, and the report must say so.
    const covered = new Set(coveredRequirementIds());
    const uncovered = expected.filter((id) => !(covered.has(id) || REQUIREMENTS.find((r) => r.id === id)?.retired));
    const unexecuted = await runSuite(new SelfTestAdapter(), []);
    assert.ok(undecidedRequirements(unexecuted.summary).includes("AS-1"));
    for (const id of uncovered) {
      assert.ok(
        undecidedRequirements(report.summary).includes(id),
        `Requirement ${id} has no case but is absent from notVerifiedRequirements.`
      );
    }

    const retired = report.requirements.find((result) => result.requirement.id === "AS-17");
    assert.ok(retired);
    assert.equal(retired.outcome, "not-applicable");
    assert.ok(retired.reasons.length === 0 || retired.reasons.every(({ text }) => text.length > 0));
  });

  it("does not report all-musts-passed while applicable requirements are untested", async () => {
    const ordinaryRead = ALL_CASES.find(({ caseId }) => caseId === "RS-1/list-streams-envelope");
    assert.ok(ordinaryRead);
    const report = await runSuite(new SelfTestAdapter(), [ordinaryRead]);

    assert.deepEqual(report.summary.failedRequirements, []);
    assert.equal(
      legacyOutcomeName(
        report.requirements.flatMap(({ cases }) => cases).find(({ caseId }) => caseId === ordinaryRead.caseId)?.outcome
      ),
      "pass"
    );
    assert.equal(
      report.summary.allApplicableMustsTestedAndPassed,
      false,
      "Coverage is incomplete (requirements remain not-tested), so allApplicableMustsTestedAndPassed must stay false even with zero failures. This is the flag's whole point: a clean run with partial coverage is not a pass."
    );
  });

  it("never counts not-applicable or not-verified requirements as passes", async () => {
    const report = await runSuite(new SelfTestAdapter());
    for (const coverage of report.coverage) {
      assert.equal(
        Object.values(coverage.verdicts).reduce((sum, count) => sum + count, 0) +
          coverage.uncovered +
          coverage.notApplicable,
        coverage.total,
        `Role ${coverage.role}: outcome counts must partition the requirement total.`
      );
      assert.equal(
        coverage.applicable,
        coverage.total - coverage.notApplicable,
        `Role ${coverage.role}: not-applicable requirements must leave the applicable denominator.`
      );
      assert.ok(
        testedCount(coverage) <= coverage.applicable,
        `Role ${coverage.role}: tested cannot exceed applicable.`
      );
    }
  });

  it("keeps the reported outcomes and coverage distinct", () => {
    const input = {
      suite: { name: "fixture", version: "1" },
      target: { id: "fixture", version: "1", baseUrl: "http://127.0.0.1:1", roles: ["authorization-server"] as const },
      run: { startedAt: "", finishedAt: "", timestampsFixed: true },
      cases: [
        {
          caseId: "AS-12/view-within-declared-schema",
          requirementId: "AS-12",
          outcome: "pass",
          assertion: "Observed.",
        },
        {
          caseId: "AS-19/authorization-code-redemption-is-not-replayable",
          requirementId: "AS-19",
          outcome: "pass",
          assertion: "Observed.",
        },
        {
          caseId: "AS-24/core-request-allows-only-one-data-access-detail",
          requirementId: "AS-24",
          outcome: "not-run",
          reason: reason.fixture("observation", "No observation."),
          assertion: "No observation.",
        },
      ] satisfies CaseResult[],
    };
    const report = buildReport(input);
    const outcome = (id: string) => report.requirements.find(({ requirement }) => requirement.id === id)?.outcome;
    assert.equal(outcome("AS-12"), "pass");
    assert.equal(outcome("AS-19"), "pass");
    assert.equal(outcome("AS-24"), "not-run");
    assert.equal(outcome("AS-17"), "not-applicable");
    assert.equal(outcome("AS-43"), "error");
    assert.equal(report.coverage[0]?.verdicts.pass, 2);
    assert.equal(testedCount(report.coverage[0] as never), 2);
    assert.equal(exitCodeFor(report), 2);
    assert.throws(() => buildReport({ ...input, target: { ...input.target, roles: [] }, cases: [] }), MISSING_ROLES);
  });

  it("keeps the separated introspection clause partial after its current cases pass", () => {
    const report = buildReport({
      suite: { name: "fixture", version: "1" },
      target: { id: "fixture", version: "1", baseUrl: "http://127.0.0.1:1", roles: ["resource-server"] },
      run: { startedAt: "", finishedAt: "", timestampsFixed: true },
      cases: [
        {
          caseId: "RS-30/separated-sparse-read-follows-frozen-introspected-floor",
          requirementId: "RS-30",
          outcome: "pass",
          assertion: "Observed.",
        },
        {
          caseId: "RS-3/ordinary-uncached-read-uses-only-authenticated-introspection",
          requirementId: "RS-3",
          outcome: "pass",
          assertion: "Observed.",
        },
      ],
    });
    assert.deepEqual(
      report.summary.incompleteMustClauses.find(({ clauseId }) => clauseId === "2.2-1"),
      { clauseId: "2.2-1", result: "error" }
    );
    assert.equal(exitCodeFor(report), 2);
  });

  it("confers no status and states coverage before any pass count stands alone", async () => {
    const report = await runSuite(new SelfTestAdapter());
    const markdown = renderMarkdown(report);

    for (const forbidden of ["certified", "certification", "Verified Operator"]) {
      assert.ok(
        !markdown.toLowerCase().includes(forbidden.toLowerCase()),
        `The rendered report must not use the word "${forbidden}": conferring status is the technical committee's act under GOVERNANCE.md Section 5.`
      );
    }
    assert.ok(markdown.includes("Coverage (tested/applicable)"), "The report must state coverage explicitly.");
    assert.ok(
      markdown.indexOf("Coverage (tested/applicable)") < markdown.indexOf("## Failures"),
      "Coverage must appear before the failures section so a skim cannot reach a pass count first."
    );
  });

  it("scopes every case to a known non-retired Section 9 item or a standalone clause", () => {
    for (const conformanceCase of ALL_CASES) {
      assert.doesNotThrow(() => assertCaseScope(conformanceCase));
    }
  });
});

describe("the CLI exit code distinguishes a partial run from a complete pass", () => {
  it("rejects a private diagnostic path that aliases a shareable report through a directory symlink", async (t) => {
    const scratch = mkdtempSync(path.join(tmpdir(), "pdpp-report-alias-"));
    t.after(() => rmSync(scratch, { recursive: true, force: true }));
    const alias = path.join(scratch, "alias");
    symlinkSync(scratch, alias, "dir");
    const report = path.join(scratch, "report.json");
    const cli = path.join(here, "..", "src", "cli.ts");
    const result = await execFileAsync(process.execPath, [
      "--import",
      "tsx",
      cli,
      "--target",
      "reference",
      "--quiet",
      "--json",
      report,
      "--private-diagnostics",
      path.join(alias, "report.json"),
    ]).then(
      () => ({ code: 0, stderr: "" }),
      (error: { code?: number; stderr: string }) => error
    );
    assert.equal(result.code, 1);
    assert.ok(result.stderr.includes("Report destinations must be distinct"));
    assert.equal(existsSync(report), false);
  });

  it("public output omits target, HTTP and review secrets while retaining failed verdicts and statuses", async (t) => {
    const scratch = mkdtempSync(path.join(tmpdir(), "pdpp-report-publication-"));
    t.after(() => rmSync(scratch, { recursive: true, force: true }));
    const fixtureTarget = path.join(here, "fixtures", "report-publication-target.ts");
    const manifest = path.join(scratch, "review.json");
    const publicJson = path.join(scratch, "report.json");
    const requirementsJson = path.join(scratch, "requirements.json");
    const assessmentJson = path.join(scratch, "assessment.json");
    const publicMarkdown = path.join(scratch, "report.md");
    const privateJson = path.join(scratch, "diagnostics.json");
    const cli = path.join(here, "..", "src", "cli.ts");
    const run = await execFileAsync(
      process.execPath,
      [
        "--import",
        "tsx",
        cli,
        "--target",
        fixtureTarget,
        "--review-evidence",
        manifest,
        "--json",
        publicJson,
        "--requirements-json",
        requirementsJson,
        "--assessment-json",
        assessmentJson,
        "--assessment-public",
        "--markdown",
        publicMarkdown,
        "--private-diagnostics",
        privateJson,
      ],
      { env: { ...process.env, PDPP_TEST_REVIEW_MANIFEST: manifest } }
    ).then(
      ({ stdout, stderr }) => ({ code: 0, stdout, stderr }),
      (error: { code?: number; stdout: string; stderr: string }) => error
    );
    assert.equal(run.code, 1, run.stderr);
    assert.equal(run.stderr, "");
    const diagnosticText = readFileSync(privateJson, "utf8");
    // The private diagnostics file keeps each recorded exchange's `wire` copy (a87682c53f): the answer's body and
    // headers and the request's ordinary query values as sent, with credentials removed. Those values may appear
    // there and nowhere else in the file; a credential (a cookie, a signed Location) may appear in neither place.
    const withoutWire = JSON.stringify(JSON.parse(diagnosticText), (key, value: unknown) =>
      key === "wire" ? undefined : value
    );
    const wireCopyOnly = new Set<string>([SENTINELS.body, SENTINELS.header, SENTINELS.query]);
    const credentials = new Set<string>([SENTINELS.cookie, SENTINELS.redirect]);
    for (const sentinel of Object.values(SENTINELS)) {
      if (wireCopyOnly.has(sentinel)) {
        assert.ok(diagnosticText.includes(sentinel), `The wire copy lost ${sentinel}`);
        assert.ok(!withoutWire.includes(sentinel), `Private evidence outside the wire copy: ${sentinel}`);
      } else {
        assert.equal(
          diagnosticText.includes(sentinel),
          !credentials.has(sentinel),
          `Unexpected private evidence treatment: ${sentinel}`
        );
      }
    }
    const diagnostic: ConformanceReport & { disclosure: string } = JSON.parse(diagnosticText);
    assert.equal(diagnostic.disclosure, "private-diagnostics");
    const failure = diagnostic.requirements
      .flatMap((requirement) => requirement.cases)
      .find(({ caseId }) => caseId === "RS-16/401-carries-resource-metadata-challenge");
    assert.ok(failure);
    assert.ok(legacyDetail(failure).includes(legacyDetail(SENTINELS)));
    assert.equal(failure.evidence?.[0]?.response.headers["set-cookie"], "<redacted>");
    assert.equal(failure.evidence?.[0]?.response.headers["x-private-header"], "<redacted>");
    assert.ok(failure.evidence?.[0]?.response.body.includes("<string>"), "the captured body still records value type");
    // A signed Location is also a credential, including in private diagnostics.
    const location = failure.evidence?.[0]?.response.headers.location;
    assert.ok(location, "the wire fixture must contribute the Location header");
    assert.equal(location, "<redacted>");
    assert.ok(!diagnosticText.includes(SENTINELS.redirect));
    assert.ok(!withoutWire.includes(SENTINELS.query), "ordinary query values stay in the wire copy only");
    // "attachment" is not suite query vocabulary, so captured evidence keeps neither its name nor its value.
    const capturedQueries = [
      ...diagnostic.requirements.flatMap((requirement) => requirement.cases),
      ...diagnostic.clauseCases,
    ]
      .flatMap((entry) => entry.evidence ?? [])
      .flatMap(({ request }) => {
        const params = URL.parse(request.url)?.searchParams;
        return params && [...params.keys()].length > 0 ? [params] : [];
      });
    assert.ok(capturedQueries.length > 0, "the wire fixture must contribute a captured query");
    assert.ok(capturedQueries.every((params) => !params.has("attachment")));
    assert.ok(capturedQueries.every((params) => [...params.values()].every((value) => value === "<redacted>")));

    // biome-ignore lint/suspicious/noBitwiseOperators: mask the standard POSIX permission bits.
    assert.equal(statSync(privateJson).mode & 0o777, 0o600);

    const texts = [
      run.stdout,
      run.stderr,
      ...[publicJson, requirementsJson, assessmentJson, publicMarkdown].map((file) => readFileSync(file, "utf8")),
    ];
    for (const sentinel of Object.values(SENTINELS)) {
      assert.ok(!texts.some((text) => text.includes(sentinel)), `Publication leaked ${sentinel}`);
    }
    assert.ok(run.stdout.includes("Observed HTTP statuses: 401"));
    const published = JSON.parse(readFileSync(publicJson, "utf8"));
    const requirements: RequirementsReport = JSON.parse(readFileSync(requirementsJson, "utf8"));
    const digest = (value: string) => `sha256:${createHash("sha256").update(value).digest("hex")}`;
    assert.deepEqual(published.target, {
      id: digest(SENTINELS.targetId),
      version: digest(SENTINELS.targetVersion),
      baseUrl: digest(diagnostic.target.baseUrl),
      reviewIdentity: diagnostic.target.reviewIdentity,
      roles: ["resource-server"],
    });
    assert.equal(requirements.header.targetId, published.target.id);
    assert.equal(requirements.header.targetVersion, published.target.version);
    assert.equal(requirements.header.targetBaseUrl, published.target.baseUrl);
    assert.deepEqual(requirements.header.targetReviewIdentity, published.target.reviewIdentity);
    assert.ok(published.summary.failedRequirements.includes("RS-16"));
    assert.deepEqual(published.reviewEvidence[0]?.artifactSha256, [
      diagnostic.reviewEvidence[0]?.evidenceFiles[0]?.sha256,
    ]);
    const { roles: _roles, ...publicScope } = published.target;
    assert.deepEqual(published.reviewEvidence[0]?.target, publicScope);

    const checker = path.join(here, "..", "scripts", "check-expectations.ts");
    const expected = path.join(scratch, "expected.json");
    const compare = (...options: string[]) =>
      execFileAsync(process.execPath, ["--import", "tsx", checker, scratch, expected, ...options]);
    await compare("--update");
    await compare();
    const compact = readFileSync(path.join(scratch, "results.json"), "utf8");
    const { identity } = JSON.parse(compact);
    assert.equal(identity.deploymentSha256, published.target.reviewIdentity.deploymentSha256);
    assert.equal(identity.adapterFixtureSha256, published.target.reviewIdentity.adapterFixtureSha256);
    assert.ok(Object.values(SENTINELS).every((sentinel) => !compact.includes(sentinel)));

    const { cases, ...withoutCases } = JSON.parse(compact);
    writeFileSync(expected, JSON.stringify({ ...withoutCases, cases, obsoleteSection: { sentinel: "pass" } }));
    await assert.rejects(compare(), EXTRA_BASELINE_SECTION);
    writeFileSync(expected, JSON.stringify(withoutCases));
    await assert.rejects(compare(), MISSING_BASELINE_SECTION);
    assert.ok(Object.hasOwn(cases, failure.caseId));
    writeFileSync(expected, JSON.stringify({ ...withoutCases, cases: { ...cases, [failure.caseId]: "sentinel" } }));
    await assert.rejects(compare(), CHANGED_CASE_OUTCOME);
    writeFileSync(expected, compact);

    const targetReviewIdentity = { ...published.target.reviewIdentity, deploymentSha256: "0".repeat(64) };
    writeFileSync(
      requirementsJson,
      JSON.stringify({ ...requirements, header: { ...requirements.header, targetReviewIdentity } })
    );
    await assert.rejects(compare(), REPORT_RUN_MISMATCH);
    writeFileSync(requirementsJson, JSON.stringify(requirements));
    writeFileSync(path.join(scratch, "adapter-fixture-manifest.json"), "different configuration");
    await assert.rejects(compare("--update"), REPORT_MANIFEST_MISMATCH);
  });

  it("exits 2 and writes private reports when executable coverage is incomplete", async (t) => {
    // Exit 0 here would let a CI gate treat 30% coverage as conformance, which
    // is precisely the misreading the three-valued contract exists to prevent.
    //
    // This uses an append-only-only fixture module, not `--target reference`,
    // so the run has no failures and only the coverage gap decides the exit code.
    const cli = path.join(here, "..", "src", "cli.ts");
    const fixtureTarget = path.join(here, "fixtures", "append-only-only-target.ts");
    const scratch = mkdtempSync(path.join(tmpdir(), "pdpp-report-"));
    t.after(() => rmSync(scratch, { recursive: true, force: true }));
    const manifest = path.join(scratch, "review.json");
    const output = path.join(scratch, "report.json");
    writeFileSync(manifest, "[]");
    writeFileSync(output, "previous contents", { mode: 0o644 });
    const result = await execFileAsync(
      process.execPath,
      ["--import", "tsx", cli, "--target", fixtureTarget, "--review-evidence", manifest, "--json", output, "--quiet"],
      { env: { ...process.env, SOURCE_DATE_EPOCH: "1758153600" } }
    ).then(
      () => ({ code: 0 }),
      (error: { code?: number }) => ({ code: error.code ?? -1 })
    );
    assert.equal(result.code, 2, "A run with no failures but untested applicable requirements must exit 2, not 0.");
    // biome-ignore lint/suspicious/noBitwiseOperators: mask the standard POSIX permission bits.
    assert.equal(statSync(output).mode & 0o777, 0o600);
    const report = JSON.parse(readFileSync(output, "utf8"));
    assert.equal(report.run.timestampsFixed, true);
    assert.deepEqual(report.reviewEvidence, []);
  });
});

describe("SHOULD-level observations are never reported as failed MUSTs", () => {
  // Protected risk: overstating a finding. Reporting an RFC "SHOULD NOT" as a
  // conformance failure tells an implementer their conforming server is
  // non-conformant — the most damaging error a conformance suite can make,
  // because the reader has no way to check the citation. A root review caught
  // exactly this: RFC 7662 Section 2.2 says an AS SHOULD NOT disclose extra
  // information about an inactive token, and Core does not raise it to a MUST,
  // but the suite was reporting it as a failed MUST.
  //
  // The oracle: an advisory case must keep its requirement out of the failed set
  // while still appearing in the summary, and must not block the all-MUSTs gate.
  it("surfaces an advisory without satisfying a numbered item's untested MUSTs", () => {
    const report = buildReport({
      suite: { name: "t", version: "0" },
      target: {
        id: "t",
        version: "0",
        baseUrl: "http://127.0.0.1:1",
        roles: ["authorization-server"],
      },
      run: { startedAt: "", finishedAt: "", timestampsFixed: true },
      cases: [
        {
          caseId: "AS-8/advisory-case",
          requirementId: "AS-8",
          outcome: "warning",
          reason: reason.shouldDeparture("A SHOULD-level observation was recorded."),
          assertion: "MUST met; SHOULD-level observation recorded.",
          detail: "RFC SHOULD NOT, not strengthened by Core.",
        },
      ],
    });

    assert.ok(
      !report.summary.failedRequirements.includes("AS-8"),
      "A SHOULD-level observation must not appear as a failed MUST."
    );
    assert.ok(
      !report.summary.failedRequirements.includes("AS-8"),
      "A warning is not a failed requirement either; the MUSTs passed."
    );
    assert.ok(
      report.summary.warningRequirements.includes("AS-8"),
      "The observation must still be visible rather than silently dropped."
    );

    const coverage = report.coverage.find((c) => c.role === "authorization-server");
    assert.equal(coverage?.verdicts.fail, 0, "A warning must not increment the failed count.");
    const result = report.requirements.find(({ requirement }) => requirement.id === "AS-8");
    assert.equal(result?.caseOutcome, "warning");
    assert.equal(result?.outcome, "error");
    assert.equal(coverage?.verdicts.warning, 0);
  });

  it("keeps an advisory visible when a sibling case on the same requirement passes", () => {
    // The requirement result for AS-8 is incomplete, so a summary built from roll-ups alone
    // would lose the observation entirely.
    const report = buildReport({
      suite: { name: "t", version: "0" },
      target: {
        id: "t",
        version: "0",
        baseUrl: "http://127.0.0.1:1",
        roles: ["authorization-server"],
      },
      run: { startedAt: "", finishedAt: "", timestampsFixed: true },
      cases: [
        {
          caseId: "AS-8/passing-sibling",
          requirementId: "AS-8",
          outcome: "pass",
          assertion: "Revocation reflected.",
        },
        {
          caseId: "AS-8/advisory-case",
          requirementId: "AS-8",
          outcome: "warning",
          reason: reason.shouldDeparture("A SHOULD-level observation was recorded."),
          assertion: "SHOULD-level observation.",
          detail: "Extra disclosure on the inactive response.",
        },
      ],
    });
    assert.ok(
      report.summary.warningRequirements.includes("AS-8"),
      "An advisory case must surface even when a sibling case passes."
    );
    assert.ok(!report.summary.failedRequirements.includes("AS-8"));
  });

  it("renders advisory case detail in markdown, separately from MUST failures", () => {
    // Protected risk: the JSON report already carries advisoryRequirements (see
    // the two cases above), but the markdown renderer had no legend entry or
    // detail section for `advisory` outcomes — a human reading the rendered
    // report, rather than the JSON, had no way to see which case produced the
    // observation or why. The plausible defect is the inverse too: an advisory
    // case leaking into the "## Failures" section, which would overstate a
    // conforming implementation as non-conformant (the exact harm this
    // describe block exists to prevent).
    const report = buildReport({
      suite: { name: "t", version: "0" },
      target: {
        id: "t",
        version: "0",
        baseUrl: "http://127.0.0.1:1",
        roles: ["authorization-server"],
      },
      run: { startedAt: "", finishedAt: "", timestampsFixed: true },
      cases: [
        {
          caseId: "AS-8/advisory-case",
          requirementId: "AS-8",
          outcome: "warning",
          reason: reason.shouldDeparture("A SHOULD-level observation was recorded."),
          assertion: "MUST met; SHOULD-level observation recorded.",
          detail: "RFC SHOULD NOT, not strengthened by Core.",
        },
      ],
    });

    const markdown = renderMarkdown(report);

    const advisoriesSection = markdown.slice(markdown.indexOf("## Warnings"), markdown.indexOf("## Not decided"));
    assert.ok(
      advisoriesSection.includes("AS-8"),
      "The Advisories section must name the requirement carrying the observation."
    );
    assert.ok(advisoriesSection.includes("AS-8/advisory-case"), "The Advisories section must show the case ID.");
    assert.ok(
      advisoriesSection.includes("RFC SHOULD NOT, not strengthened by Core."),
      "The Advisories section must show the case detail, not just the requirement ID."
    );

    const failuresSection = markdown.slice(markdown.indexOf("## Failures"), markdown.indexOf("## Warnings"));
    assert.ok(!failuresSection.includes("AS-8"), "An advisory-only requirement must not appear under Failures.");
    assert.ok(
      failuresSection.includes("No failed Section 9 requirements in this run."),
      "MUST-failure rendering must be unchanged: zero fails still reports as none."
    );
  });
});

describe("the report records the adopted spec revision", () => {
  const target = {
    id: "t",
    version: "0",
    baseUrl: "http://127.0.0.1:1",
    roles: ["authorization-server"] as const,
  };
  const run = { startedAt: "", finishedAt: "", timestampsFixed: true };

  it("defaults to the adopted revision", () => {
    const report = buildReport({ suite: { name: "t", version: "0" }, target, run, cases: [] });
    assert.equal(report.specVersion, "0.1");
    assert.equal(report.clauseCoverage.specVersion, "0.1");
  });

  it("names the revision in the rendered report", () => {
    const report = buildReport({ suite: { name: "t", version: "0" }, target, run, cases: [] });
    const markdown = renderMarkdown(report);
    assert.ok(markdown.includes("Clause inventory: spec revision v0.1"));
    assert.ok(markdown.includes("Clause coverage at v0.1:"));
  });
});

it("renders suite labels as literal text in the Markdown header", () => {
  const report = buildReport({
    suite: { name: "Core *draft*", version: "0.2.0_rc" },
    target: { id: "t", version: "0", baseUrl: "http://127.0.0.1:1", roles: ["authorization-server"] },
    run: { startedAt: "", finishedAt: "", timestampsFixed: true },
    cases: [],
  });
  assert.ok(renderMarkdown(report).includes("Suite: Core \\*draft\\* v0.2.0\\_rc"));
});

it("keeps undeclared, unpinned and revision-bound processing profile claims distinct", () => {
  const sha256 = "a".repeat(64);
  const claim = profileClaimReceipt({
    source: "private fixture inventory",
    profiles: ["legacy processing fixture", { id: "p", version: "candidate", sha256 }],
  });
  assert.equal(profileClaimReceipt().status, "undeclared");
  assert.deepEqual(profileClaimReceipt({ source: "inventory", profiles: [] }).profiles, []);
  assert.equal(claim.profiles?.[0]?.status, "unpinned");
  assert.equal(claim.profiles?.[1]?.documentSha256, sha256);
  assert.equal(JSON.stringify(claim).includes("private fixture inventory"), false);
  assert.throws(() =>
    profileClaimReceipt({ profiles: [{ id: "p", version: "1", sha256: "missing" }], source: "fixture" })
  );
});
