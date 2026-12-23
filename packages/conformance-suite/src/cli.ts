#!/usr/bin/env node
import { createHash, randomUUID } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { basename, dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { parse as parseYaml } from "yaml";
// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The suite runner CLI.
//
// A target is supplied as a module path exporting a default TargetAdapter
// factory, which is what keeps the suite black-box: the CLI never knows what it
// is testing beyond the contract. `--target self-test` runs the bundled
// in-process self-test target, which is how the suite demonstrates itself.
//
import { runAdmissions } from "./cli/admissions.ts";
import {
  AssessmentOptionError,
  ATTESTATION_OPTIONS,
  ATTESTATION_USAGE,
  attestationScreening,
} from "./cli/assessment-options.ts";
import type { ParsedGroup } from "./cli/group-selection.ts";
import { readGroupIds, selectGroup } from "./cli/group-selection.ts";
import { GuidedStartError, runGuidedStart } from "./cli/guided-start.ts";
import { readRunWorksheets, verifyWorksheetTarget, WorksheetError } from "./cli/worksheets.ts";
import type { TargetAdapter } from "./harness/adapter.ts";
import { isBootCredentialAdoptionError } from "./harness/boot-adoption-error.ts";
import { endAfterAbandonedCases } from "./harness/case-time-limit.ts";
import { rolePlan } from "./plan.ts";
import { renderAssessmentMarkdown } from "./report/assessment-markdown.ts";
import { renderAssessmentText } from "./report/assessment-text.ts";
import { attachCandidate490, candidate490Heading, candidate490Report } from "./report/candidate-490.ts";
import { inspectReportClassification } from "./report/classification.ts";
import { configurationSha256, readEvidencePack, writeEvidencePack } from "./report/evidence-pack.ts";
import {
  importLegacyAssessment,
  LegacyImportError,
  renderMigratedMarkdown,
  renderMigratedText,
} from "./report/legacy-import.ts";
import { checkDestinations, ReportPathError, writePrivateReport } from "./report/local-files.ts";
import { renderMarkdown } from "./report/markdown.ts";
import { publicAssessmentReport } from "./report/publish.ts";
import { buildRequirementsReport, readSpecText } from "./report/requirements.ts";
import type { PackResults } from "./report/rerun-pack.ts";
import {
  exchangesByRecord,
  failureExchanges,
  privateFamilyResults,
  RESULTS_FORMAT,
  readPackResults,
  receiptsForRun,
  unitsToRun,
} from "./report/rerun-pack.ts";
import type { RecordedRerunIdentity } from "./report/rerun-plan.ts";
import { mergeRerunCaseReceipts, rerunIdentityMismatches, selectCasesForRerun } from "./report/rerun-plan.ts";
import type { AssessmentReport, ConformanceReport } from "./report/result.ts";
import {
  assertCaseScope,
  combineExitCodes, exitCodeFor,
  validateTargetRoles,
  withAssessedRecords,
  withStatementAnswers,
} from "./report/result.ts";
import type { ReviewEvidenceInput } from "./report/review-evidence.ts";
import { ReviewEvidenceError } from "./report/review-evidence.ts";
import { assertRerunTarget, SuitePublicationIdentityError, shareableReport } from "./report/shareable.ts";
import { parseApplicabilityDeclarations } from "./requirements/applicability.ts";
import { CAPABILITY_CONSISTENCY } from "./requirements/capability-consistency.ts";
import { isCoreRole, SPEC_SOURCE } from "./requirements/catalog.ts";
import {
  assertStatementSubject,
  buildStatementList,
  readStatementAnswers,
  StatementAnswersError,
} from "./requirements/statements.ts";
import type { RerunSelection, SuiteObservations } from "./suite.ts";
import { ALL_CASES, runAssessedSuite, SUITE } from "./suite.ts";
import { SUITE_SHA256 } from "./suite-identity.ts";
import type { HttpTargetConfig } from "./targets/http-target.ts";
import { httpTargetFromConfig } from "./targets/http-target.ts";
import { SelfTestAdapter } from "./targets/self-test-adapter.ts";
import { registeredFamilyCaseList } from "./tests/family-registry.ts";

const USAGE = `pdpp-conformance --target <self-test|config.json|module-path> [options]
pdpp-conformance print-selection-fixture
pdpp-conformance sign-statements --help

Options:
  --import-legacy <report.json> --subject <subject.json>
                     Migrate a legacy assessment without dropping a case. Every row is kept;
                     the result is never complete. Subject file: {"id","version","limits"}.
                     Use --json and --markdown for output. Exit 1 on a failure, else 2.
  --check-classification <report.json>
                     Check the publisher's §9.4 and §9.5 assertion classifications offline.
  init [--answers FILE]
                     Create the capability and deployment worksheets and preview the plan offline.
  --plan <role>      Print the case and obligation inventory without opening a target.
                     Use client, authorization-server or resource-server.
  --check-target <role>
                     Validate local target configuration and role before running cases.
                     Requires --target. A module factory can start resources when loaded.
  --case <id>        Run one case against the selected target. Other evidence stays incomplete.
  --cases <list>     Run only these tests, named as an evidence pack's receipts name them: legacy:<caseId> or
                     family:<caseId>. Comma separated, or @path to a file with one id per line (blank lines
                     and # comments ignored). With --evidence-pack, --json or --assessment-json the run is
                     saved in the usual layout, marked partial (commandMode "group"); a requirement none of
                     the tests touch is not judged.
  --pics <path>      Read capability answers; defaults to pics.yaml when present.
  --pixit <path>     Read deployment checks; defaults to pixit.yaml when present.
  --core-candidate 490
                     Include an applicability preview alongside the unchanged locked Core report.
                     Pending editor wording, never a conformance classification.
  --match-report <path>
                     Check the target against an earlier shareable Core report before cases run.
                     Reproduce the same target and fixture. After a repair, run the new build separately.
  --target <t>       One of:
                       "self-test"  the suite's bundled in-process stand-ins (former name "reference")
                       a .json path  an HTTP target config (see README)
                       a module path whose default export returns a TargetAdapter
  --json <path>      Write the machine-readable report to this path.
  --markdown <path>  Write the human-readable report to this path.
  --evidence-pack <dir>
                     Save a full run in a new directory: public/ report views safe to share, private/ results
                     and the request and answer behind each failure, and a manifest with a sha256 per file.
  --rerun-failed <pack-dir>
                     Rerun only the cases still open in a pack (Fail, Inconclusive, Error, or Not run behind a
                     failure), keep every other result, and write the merged run with --evidence-pack <new dir>.
                     Refused if the suite release, product name or version, roles, capability answers, target
                     configuration, pics.yaml or pixit.yaml differ from the pack.
  --assessment-json <path>
                     Write the assessment (one of Pass, Warning, Fail, Inconclusive, Not run, Error,
                     Not applicable or Uncovered per Core record) as JSON. A full run always prints it; these flags save it.
  --assessment-markdown <path>
                     Write the same assessment as Markdown.
  --assessment-public
                     Hide private target source citations in assessment JSON, Markdown and stdout.
                     Verdicts are unchanged; the default still includes the citations.
  statement-list [--output <path>]
                     Write the release's statement list; defaults to standard output.
  --statements <file>
                     Read unsigned product answers. An Attested answer is never Pass.
  --statements <file> --trust-root <file> --subject <pins.json> [--revocations <file>] [--now <iso>]
                     Screen signed statements separately without changing an outcome or the exit code.
  --requirements-json <path>
                     Write one machine-readable result per spec clause (MUST and SHOULD).
  admissions --report <file> --intake <file>
                     Evaluate Appendix A eligibility without awarding a status.
  --review-evidence <path>
                     Verify a JSON review manifest and its relative artifacts.
  --private-diagnostics <path>
                     Write raw case evidence and target metadata to a private JSON file.
  --quiet            Do not print the markdown report to stdout.

Exit codes:
  0  Every applicable MUST passed executable cases, and the assessment is complete with no failure.
  1  A MUST failed a case, human review or the assessment, or the suite could not produce a report.
  2  Evidence is incomplete (a duty is Inconclusive, Not run or Error) and nothing failed.
See REVIEW.md for the review manifest format and assessment instructions.
`;

/**
 * A whole-string `${ENV_VAR}` placeholder. Anchored so a config value that merely
 * contains the syntax is left alone rather than partially substituted.
 */
const ENV_PLACEHOLDER = /^\$\{(?<name>[A-Z0-9_]+)\}$/u;

class CliError extends Error {
  /** A failure to load the adapter module, whose cause the private diagnostic file may record. */
  /**
   * The cause carries text the default output must not print (a path, a configured value, a message the adapter or a
   * file under test wrote). It goes to the private diagnostic file when the operator asks for one.
   */
  readonly privateCause: boolean;

  constructor(message: string, options?: { readonly cause?: unknown; readonly privateCause?: boolean }) {
    super(message, options?.cause === undefined ? undefined : { cause: options.cause });
    this.privateCause = options?.privateCause ?? false;
  }
}

/**
 * The error classes and codes a failed adapter load may print. The values belong to the suite, not to the adapter: a
 * product's own error class or code can carry a configured value, so anything not listed prints as "other" and is kept
 * only in the private diagnostic file.
 */
const LOAD_ERROR_CLASSES: ReadonlySet<string> = new Set([
  "AggregateError",
  "Error",
  "EvalError",
  "RangeError",
  "ReferenceError",
  "SyntaxError",
  "TypeError",
  "URIError",
]);
const LOAD_ERROR_CODES: ReadonlySet<string> = new Set([
  "EACCES",
  "EISDIR",
  "ENOENT",
  "ENOTDIR",
  "ERR_INVALID_MODULE_SPECIFIER",
  "ERR_INVALID_PACKAGE_CONFIG",
  "ERR_MODULE_NOT_FOUND",
  "ERR_PACKAGE_PATH_NOT_EXPORTED",
  "ERR_REQUIRE_ASYNC_MODULE",
  "ERR_REQUIRE_ESM",
  "ERR_UNKNOWN_FILE_EXTENSION",
  "ERR_UNSUPPORTED_DIR_IMPORT",
  "ERR_UNSUPPORTED_ESM_URL_SCHEME",
  "MODULE_NOT_FOUND",
]);

/**
 * Resolves `${ENV_VAR}` placeholders in a target config against the environment.
 *
 * Target configs are committed; per-boot credentials must not be. A server that
 * mints a fresh owner token on every start cannot have that token checked in --
 * the committed value is stale the moment it is written, and a reader who trusts
 * it runs against a target that refuses every request. Worse, a real deployment's
 * credential committed by habit is a credential leak.
 *
 * So a config carries the NAME of the variable holding the secret, and the value
 * arrives at runtime. Missing variables fail loudly here rather than surfacing
 * later as an unexplained 401 from the target.
 */
function resolveEnvPlaceholders(value: unknown): unknown {
  if (typeof value === "string") {
    const name = ENV_PLACEHOLDER.exec(value)?.groups?.name;
    if (!name) {
      return value;
    }
    const resolved = process.env[name];
    if (resolved === undefined || resolved === "") {
      throw new CliError(`Set ${name} in the environment used to run the suite.`);
    }
    return resolved;
  }
  if (Array.isArray(value)) {
    return value.map(resolveEnvPlaceholders);
  }
  if (value !== null && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, resolveEnvPlaceholders(item)]));
  }
  return value;
}

function readJsonFile(path: string, label: string): unknown {
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch (cause) {
    throw new CliError(`${label} must be a readable JSON file.`, { cause });
  }
}

async function loadAdapter(target: string): Promise<TargetAdapter> {
  // "reference" is the self-test's former name, still accepted so existing commands keep working.
  if (target === "self-test" || target === "reference") {
    // The bundled self-test also runs every family case, each against the suite's fault-free stand-in.
    // Its stand-ins state their own short lifetimes, so the cases wait seconds, not the minute a real product needs.
    return new SelfTestAdapter(undefined, undefined, { families: true, shortWaits: true });
  }
  // A JSON config describes a real server over HTTP, so pointing the suite at a
  // deployment is a config change rather than a code change.
  if (target.endsWith(".json")) {
    const config = readJsonFile(target, "Target configuration");
    const { applicability, ...parsed } = resolveEnvPlaceholders(config) as {
      applicability?: unknown;
      kind?: string;
    };
    if (parsed.kind !== undefined) {
      // A product-specific kind (formerly `reference-as`) now runs as a module from the product's own repository.
      throw new CliError(
        "This target configuration names a product-specific kind, which is not a suite target. Run that product's target module from its own repository (docs/targets/README.md)."
      );
    }
    const adapter = httpTargetFromConfig(parsed as unknown as HttpTargetConfig);
    // Evidence for Core conditions that gate duties. A flag in `capabilities` cannot stand in for it.
    try {
      return Object.assign(adapter, { applicability: parseApplicabilityDeclarations(applicability) });
    } catch (cause) {
      await adapter.teardown();
      throw new CliError(
        "Target `applicability` must declare topology as separated or co-located with a role manifest or verified metadata.",
        { cause }
      );
    }
  }
  try {
    const module = (await import(pathToFileURL(resolve(target)).href)) as {
      default?: () => TargetAdapter | Promise<TargetAdapter>;
    };
    if (typeof module.default === "function") {
      return await module.default();
    }
  } catch (cause) {
    throw new CliError(
      `Could not initialize the target adapter module (${loadFailureReason(cause)}). Rerun with --private-diagnostics <new file> for detail.`,
      { cause, privateCause: true }
    );
  }
  throw new CliError("Target adapter module must default-export a function returning a TargetAdapter.");
}

/**
 * The error class and a reason code of a failed adapter load, each taken from the fixed lists above, and nothing else.
 * The cause's message can hold a local path or a value from the adapter's own configuration, which the private
 * diagnostic file exists to keep out of the default output, so it is never printed here. A class or code that the
 * suite does not list prints as "other"; a cause with no code prints "none".
 */
function loadFailureReason(cause: unknown): string {
  const className = cause instanceof Error && LOAD_ERROR_CLASSES.has(cause.name) ? cause.name : "other";
  const { code } = (cause ?? {}) as { code?: unknown };
  let reasonCode = "none";
  if (typeof code === "string") {
    reasonCode = LOAD_ERROR_CODES.has(code) ? code : "other";
  }
  return `${className}, ${reasonCode}`;
}

async function loadPreparedTarget(target: string, validate: (adapter: TargetAdapter) => void): Promise<TargetAdapter> {
  const adapter = await loadAdapter(target);
  try {
    validate(adapter);
    return adapter;
  } catch (error) {
    try {
      await adapter.teardown();
    } catch {
      // Preserve the error that tells the operator how to fix the selection.
    }
    throw error;
  }
}

async function checkTarget(target: string | undefined, role: string, options: readonly string[]): Promise<number> {
  if (
    !(target && isCoreRole(role)) ||
    options.some((key) => !["check-target", "target", "quiet", "help"].includes(key))
  ) {
    throw new CliError("Use --target <config.json or adapter module> --check-target <Core role> on its own.");
  }
  const adapter = await loadPreparedTarget(target, (candidate) => {
    try {
      validateTargetRoles(candidate.roles);
    } catch (error) {
      throw new CliError("List each supported Core role once in the target configuration.", { cause: error });
    }
    if (!candidate.roles.includes(role)) {
      throw new CliError(`This target configuration does not declare the ${role} role.`);
    }
    if (![candidate.targetId, candidate.targetVersion].every((value) => typeof value === "string" && value.trim())) {
      throw new CliError("Provide a target ID and the deployment revision in the target configuration.");
    }
    // A client-only adapter can allocate its controlled peer inside setup.
    if (candidate.roles.some((claimed) => claimed !== "client")) {
      const base = URL.parse(candidate.baseUrl);
      if (
        !(base && ["http:", "https:"].includes(base.protocol)) ||
        base.username ||
        base.password ||
        base.search ||
        base.hash
      ) {
        throw new CliError("Provide an HTTP target base without credentials, query parameters or a fragment.");
      }
    }
    if (!candidate.capabilities || typeof candidate.setup !== "function" || typeof candidate.teardown !== "function") {
      throw new CliError("Provide the target capabilities, setup and teardown before running the suite.");
    }
  });
  const arrangement = {
    ownerApproval: typeof adapter.stageApproval === "function",
    selectionFixture: typeof adapter.selectionFixture === "function",
    clientActions: "clientUnderTest" in adapter || typeof adapter.createClientTarget === "function",
  };
  try {
    await adapter.teardown();
  } catch (cause) {
    throw new CliError("The target was loaded but its teardown failed. Check the adapter's local cleanup.", { cause });
  }
  process.stdout.write(`${JSON.stringify({ roles: adapter.roles.map((role) => (isCoreRole(role) ? role : "other")), arrangement, casesRun: 0 })}\n`);
  return 0;
}

/** Write the raw cause of a failed run to a new private file, never over an existing one. */
function recordRunError(privatePath: string, error: unknown): void {
  // On failure a report may never have validated its input artifacts. Only
  // create a new file. An existing input, symlink or prior run is preserved.
  const message = error instanceof Error ? (error.stack ?? error.message) : String(error);
  // The class and code as the product wrote them: the default output prints only the suite's own listed values.
  const { code } = (error ?? {}) as { code?: unknown };
  const cause = {
    ...(error instanceof Error && { class: error.name }),
    ...(typeof code === "string" && { code }),
  };
  try {
    writeFileSync(privatePath, JSON.stringify({ disclosure: "private-diagnostics", status: "run-error", message, cause }), {
      flag: "wx",
      mode: 0o600,
    });
  } catch (cause) {
    throw new CliError("The suite failed and could not create the private diagnostic file. Use a new file path.", {
      cause,
    });
  }
}

function executionFailure(error: unknown, privatePath?: string): never {
  if (isBootCredentialAdoptionError(error)) throw error;
  if (error instanceof CliError || error instanceof ReviewEvidenceError) {
    throw error;
  }
  if (privatePath) {
    recordRunError(privatePath, error);
    throw new CliError("The suite stopped before producing a report. Details are in the private diagnostic file.");
  }
  throw new CliError(
    "The suite stopped before producing a report. Use --private-diagnostics with a new file to inspect the cause."
  );
}

function printPlan(role: string, options: readonly string[]): number {
  if (!isCoreRole(role) || options.some((key) => !["plan", "quiet", "help"].includes(key))) {
    throw new CliError("Use --plan with one Core role and no target or output paths.");
  }
  process.stdout.write(`${JSON.stringify(rolePlan(role), null, 2)}\n`);
  return 0;
}

function checkPublishedReport(path: string, options: readonly string[]): number {
  if (options.some((key) => !["check-classification", "quiet", "help"].includes(key))) {
    throw new CliError("Use --check-classification with one report path.");
  }
  const receipt = inspectReportClassification(readFileSync(path));
  process.stdout.write(`${JSON.stringify(receipt, null, 2)}\n`);
  return receipt.checks.some((row) => row.status === "fail") ? 1 : 0;
}

function importLegacy(values: ReturnType<typeof parseCli>["values"]): number {
  const allowed = ["import-legacy", "subject", "json", "markdown", "quiet", "help"];
  const { subject } = values;
  if (subject === undefined || Object.keys(values).some((key) => !allowed.includes(key))) {
    throw new CliError("Use --import-legacy with --subject and optional --json, --markdown or --quiet.");
  }
  const source = values["import-legacy"] as string;
  checkDestinations(
    [values.json, values.markdown].filter((path) => path !== undefined),
    [source, subject]
  );
  let migrated: ReturnType<typeof importLegacyAssessment>;
  try {
    migrated = importLegacyAssessment(
      readJsonFile(source, "The legacy assessment"),
      readJsonFile(subject, "The subject file") as never
    );
  } catch (cause) {
    throw new CliError(cause instanceof LegacyImportError ? cause.message : "The legacy import failed.", { cause });
  }
  if (values.json) {
    writePrivateReport(values.json, `${JSON.stringify(migrated, null, 2)}\n`);
  }
  if (values.markdown) {
    writePrivateReport(values.markdown, renderMigratedMarkdown(migrated));
  }
  if (!values.quiet) {
    process.stdout.write(renderMigratedText(migrated));
  }
  return migrated.exitCode;
}

function renderRunOutput(report: ReturnType<typeof shareableReport>, markdown: string): string {
  if (!report.run.selectedCaseId) {
    return markdown;
  }
  if (report.run.selectedCaseId === CAPABILITY_CONSISTENCY.id && report.capabilityConsistency) {
    return `${report.capabilityConsistency.outcome.toUpperCase()} ${CAPABILITY_CONSISTENCY.id}\n`;
  }
  const [result] = report.requirements.flatMap((row) => row.cases).concat(report.clauseCases);
  if (!result) {
    return markdown;
  }
  return `${result.outcome.toUpperCase()} ${result.caseId}\nThis run covers one case. Other checks were outside this run.\n`;
}

function screeningFor(values: ReturnType<typeof parseCli>["values"]) {
  try {
    return attestationScreening(values, `Use ${ATTESTATION_USAGE}.`);
  } catch (cause) {
    throw new CliError(cause instanceof AssessmentOptionError ? cause.message : "Could not read the statements.", {
      cause,
    });
  }
}

function assessmentInputs(values: RunValues, oneCase: boolean) {
  // Trust options keep selecting the separate signed-statement workflow.
  const signed = [values["trust-root"], values.subject, values.revocations, values.now].some(
    (path) => path !== undefined
  );
  const screen = signed ? screeningFor(values) : undefined;
  const answers =
    !signed && values.statements !== undefined
      ? readStatementAnswers(readJsonFile(values.statements, "The statement answers"), SUITE.version)
      : undefined;
  const assessmentPaths = [values["assessment-json"], values["assessment-markdown"]];
  if (oneCase && (screen || answers || assessmentPaths.some((path) => path !== undefined))) {
    throw new CliError("A one-case run has no assessment. Run the whole suite to assess and attest.");
  }
  return { screen, answers, assessmentPaths };
}

function selectCase(caseId: string | undefined, reviewEvidencePath: string | undefined) {
  const selectedCase = caseId === undefined ? undefined : ALL_CASES.find((entry) => entry.caseId === caseId);
  if (caseId !== undefined && !selectedCase) {
    throw new CliError("Unknown case. Use --plan to find the exact case ID.");
  }
  if (selectedCase && reviewEvidencePath) {
    throw new CliError("Use a full run to attach review evidence.");
  }
  return selectedCase;
}

/** `--cases`: the tests one group run executes. An id the suite does not know is a usage error naming it. */
function selectGroupFromOptions(values: ReturnType<typeof parseCli>["values"]): ParsedGroup | undefined {
  if (values.cases === undefined) {
    return;
  }
  if (values.case !== undefined || values["review-evidence"] !== undefined) {
    throw new CliError("Use --cases on its own, not with --case or --review-evidence.");
  }
  let ids: readonly string[];
  try {
    ids = readGroupIds(values.cases);
  } catch (cause) {
    throw new CliError("The --cases list file is not readable.", { cause });
  }
  const { group, unknown } = selectGroup(ids, {
    legacy: new Set(ALL_CASES.map(({ caseId }) => caseId)),
    family: new Set(registeredFamilyCaseList().map(({ caseId }) => caseId)),
  });
  if (ids.length === 0) {
    throw new CliError("--cases names no tests. Use legacy:<caseId> or family:<caseId>.");
  }
  if (unknown.length > 0) {
    throw new CliError(
      `Unknown tests in --cases: ${unknown.join(", ")}. Name each as legacy:<caseId> or family:<caseId>, as the pack receipts do.`
    );
  }
  return group;
}

/** `--case capability-consistency` runs only the worksheet diagnostic: no Core case, no assessment. */
function runScope(values: ReturnType<typeof parseCli>["values"]) {
  if (values.case === CAPABILITY_CONSISTENCY.id) {
    if (values["review-evidence"]) {
      throw new CliError("Use a full run to attach review evidence.");
    }
    return {
      cases: [] as typeof ALL_CASES,
      diagnosticOnly: true,
      group: undefined,
      selectedCase: undefined,
      selectedCaseId: CAPABILITY_CONSISTENCY.id as string,
    };
  }
  const group = selectGroupFromOptions(values);
  const selectedCase = selectCase(values.case, values["review-evidence"]);
  return {
    cases: selectedCase
      ? [selectedCase]
      : group
        ? ALL_CASES.filter(({ caseId }) => group.legacy.has(caseId))
        : ALL_CASES,
    diagnosticOnly: false,
    group,
    selectedCase,
    selectedCaseId: selectedCase?.caseId,
  };
}

function verifyRerunTarget(original: unknown, target: ConformanceReport["target"]): void {
  try {
    const { fixturePinned } = assertRerunTarget(original, {
      suiteSha256: SUITE_SHA256,
      specSha256: SPEC_SOURCE.sha256,
      target,
    });
    process.stderr.write("Matched declared target identity, role scope, suite and Core revision.\n");
    if (fixturePinned) {
      process.stderr.write("Matched reported deployment and adapter fixture pins.\n");
    } else {
      process.stderr.write("The earlier report has no deployment or fixture pins. Verify them separately.\n");
    }
    if (target.roles.length === 1 && target.roles[0] === "client") {
      process.stderr.write("This client-only rerun did not verify the peer endpoint.\n");
    }
  } catch (cause) {
    // The mismatch messages are fixed suite sentences (SuitePublicationIdentityError). Anything else, a message from a
    // parser or a runtime, goes to the private file.
    throw new CliError(
      cause instanceof SuitePublicationIdentityError
        ? cause.message
        : "The rerun target did not match the earlier report. Rerun with --private-diagnostics <new file> for detail.",
      { cause, privateCause: !(cause instanceof SuitePublicationIdentityError) }
    );
  }
}

function parseCli() {
  return parseArgs({
    options: {
      target: { type: "string" },
      pics: { type: "string" },
      pixit: { type: "string" },
      case: { type: "string" },
      cases: { type: "string" },
      "core-candidate": { type: "string" },
      "match-report": { type: "string" },
      plan: { type: "string" },
      "check-target": { type: "string" },
      "check-classification": { type: "string" },
      "import-legacy": { type: "string" },
      json: { type: "string" },
      markdown: { type: "string" },
      "requirements-json": { type: "string" },
      "evidence-pack": { type: "string" },
      "rerun-failed": { type: "string" },
      "assessment-json": { type: "string" },
      "assessment-markdown": { type: "string" },
      "assessment-public": { type: "boolean" },
      ...ATTESTATION_OPTIONS,
      "review-evidence": { type: "string" },
      "private-diagnostics": { type: "string" },
      quiet: { type: "boolean", default: false },
      help: { type: "boolean", default: false },
    },
  });
}

function writeStatementList(args: readonly string[]): number {
  const { values } = parseArgs({ args: [...args], options: { output: { type: "string" } } });
  const json = `${JSON.stringify(buildStatementList(SUITE.version), null, 2)}\n`;
  if (values.output) {
    writePrivateReport(values.output, json);
  } else {
    process.stdout.write(json);
  }
  return 0;
}

async function main(): Promise<number> {
  if (process.argv[2] === "print-selection-fixture") {
    if (process.argv.length !== 3) {
      throw new CliError("Usage: pdpp-conformance print-selection-fixture");
    }
    const { selectionDescriptors } = await import("./harness/seed/selection-seed.ts");
    process.stdout.write(`${JSON.stringify(selectionDescriptors().document, null, 2)}\n`);
    return 0;
  }
  if (process.argv[2] === "statement-list") {
    return writeStatementList(process.argv.slice(3));
  }
  if (process.argv[2] === "sign-statements") {
    const args = process.argv.slice(3);
    if (args.length === 1 && args[0] === "--help") {
      process.stdout.write(
        "pdpp-conformance sign-statements — sign reviewed maker statements for one finished run\n" +
        "  --run RUNDIR [--run RUNDIR ...] --slots DIR --party-id ID --party-name NAME\n" +
        "  [--declarations DIR] [--dry-run] [--accept-all] [--out DIR] [--config-dir DIR]\n" +
        "  [--suite DIR] [--key FILE] [--days N] [--now TIME] [--report FILE]\n" +
        "  [--signer-name NAME] [--signer-title TITLE] [--signer-org ORG]\n" +
        "  --verify-declarations SIGNEDDIR --run RUNDIR [--suite DIR]\n",
      );
      return 0;
    }
    const { main: signStatements, runCli } = await import("../scripts/statement-signer-core.mjs");
    const suiteDir = fileURLToPath(new URL("../", import.meta.url));
    return await runCli(() => signStatements(args, { suiteDir }));
  }
  if (process.argv[2] === "init") {
    return await runGuidedStart(process.argv.slice(3));
  }
  if (process.argv[2] === "admissions") {
    return runAdmissions(process.argv.slice(3));
  }
  // The run command (start a product from its kit, run the suite, stop it) and its result comparison.
  if (["run", "pins", "compare", "assemble", "check-kit", "kit-test"].includes(process.argv[2] ?? "")) {
    const { main: runMain } = await import("./run/main.ts");
    // As src/run/main.ts does: everything the run started is stopped and confirmed by now; a stray handle must not keep
    // this process waiting.
    process.exit(await runMain(process.argv.slice(2)));
  }
  const { values } = parseCli();
  if (values.help) {
    process.stdout.write(USAGE);
    return 0;
  }
  if (values["core-candidate"] !== undefined) {
    if (values["core-candidate"] !== "490") {
      throw new CliError("The only supported Core candidate is 490.");
    }
    if (values["check-target"] || values["import-legacy"] || values["check-classification"] || values.plan) {
      throw new CliError("--core-candidate 490 is available only when running cases.");
    }
  }
  if (values["check-target"] !== undefined) {
    return checkTarget(values.target, values["check-target"], Object.keys(values));
  }
  if (values["import-legacy"] !== undefined) {
    return importLegacy(values);
  }
  if (values["check-classification"] !== undefined) {
    return checkPublishedReport(values["check-classification"], Object.keys(values));
  }
  if (values.plan !== undefined) {
    return printPlan(values.plan, Object.keys(values));
  }
  if (!values.target) {
    process.stdout.write(USAGE);
    return 1;
  }
  return await runTarget({ ...values, target: values.target });
}

/** The part of the target configuration a rerun must find unchanged, before `${ENV}` values are filled in. */
function targetConfiguration(target: string): unknown {
  if (target === "self-test" || target === "reference") {
    return { kind: "self-test" };
  }
  if (target.endsWith(".json")) {
    return { kind: "config", config: readJsonFile(target, "Target configuration") };
  }
  try {
    return {
      kind: "module",
      sha256: createHash("sha256")
        .update(readFileSync(resolve(target)))
        .digest("hex"),
    };
  } catch (cause) {
    throw new CliError("Could not read the target adapter module.", { cause });
  }
}

function worksheetConfiguration(files: readonly string[]): Record<string, unknown> {
  return Object.fromEntries(
    files.map((path) => {
      try {
        return [basename(path), parseYaml(readFileSync(path, "utf8"), { maxAliasCount: 0 }) as unknown];
      } catch (cause) {
        throw new CliError("Could not read the worksheets again to record the configuration.", { cause });
      }
    })
  );
}

/** What an earlier pack must have recorded for this run to continue it. */
function rerunMismatchMessage(mismatches: readonly string[]): string {
  return `The rerun does not match the pack: ${mismatches.join(", ")}. Run the whole suite again with --evidence-pack to start a new pack.`;
}

interface RerunSource {
  readonly manifestSha256: string;
  readonly results: PackResults;
}

function checkRerunOptions(values: RunValues): void {
  if (values["rerun-failed"] === undefined) {
    return;
  }
  if (values.cases !== undefined) {
    throw new CliError("Use --rerun-failed on its own, not with --cases.");
  }
  if (values.case !== undefined || values["review-evidence"] !== undefined || values["match-report"] !== undefined) {
    throw new CliError(
      "Use --rerun-failed with --target and --evidence-pack, not with --case, --review-evidence or --match-report."
    );
  }
  if (values["evidence-pack"] === undefined) {
    throw new CliError("Use --evidence-pack <new directory> with --rerun-failed to save the merged run.");
  }
}

function loadRerunSource(directory: string): RerunSource {
  const pack = readEvidencePack(directory);
  let results: PackResults;
  try {
    results = readPackResults(pack.results);
  } catch (cause) {
    throw new CliError("The pack results are not readable. Rerun with --private-diagnostics <new file> for detail.", {
      cause,
      privateCause: true,
    });
  }
  if (results.group) {
    throw new CliError("This pack is a partial group run, which a rerun cannot continue. Run the whole suite again.");
  }
  if (results.reviewEvidence) {
    throw new CliError(
      "This pack includes review evidence, which a rerun cannot reproduce. Run the whole suite again."
    );
  }
  return { manifestSha256: pack.manifestSha256, results };
}

/** Everything the pack writer needs beyond the report: how the run was configured, and the pack it continues. */
interface PackInput {
  readonly group?: readonly string[];
  readonly identity: RecordedRerunIdentity;
  readonly observations: SuiteObservations;
  readonly parent?: RerunSource;
  readonly unscreenedAssessment: AssessmentReport | undefined;
}

/** What a pack run needs: the pack it continues, if any, and the identity this run records. */
function packContext(values: RunValues & { target: string }, worksheets: ReturnType<typeof readRunWorksheets>) {
  const pack = values["evidence-pack"];
  if (pack !== undefined && existsSync(resolve(pack))) {
    // Refuse before the target starts, not after a long run: a pack is never written over.
    throw new ReportPathError("Choose a new evidence-pack directory in an existing writable folder.");
  }
  const rerunDirectory = values["rerun-failed"];
  const parent = rerunDirectory === undefined ? undefined : loadRerunSource(rerunDirectory);
  const configuration =
    pack === undefined
      ? undefined
      : configurationSha256({
          target: targetConfiguration(values.target),
          worksheets: worksheetConfiguration(worksheets.files),
        });
  const identityOf = (candidate: TargetAdapter): RecordedRerunIdentity => ({
    suiteSha256: SUITE_SHA256,
    specSha256: SPEC_SOURCE.sha256,
    targetId: candidate.targetId,
    targetVersion: candidate.targetVersion,
    roles: validateTargetRoles(candidate.roles),
    ...(worksheets.pics && { capabilityAnswers: worksheets.pics.answers }),
    ...(configuration && { configurationSha256: configuration }),
  });
  return { parent, identityOf };
}

function verifyRerunIdentity(parent: RerunSource | undefined, current: RecordedRerunIdentity): void {
  const mismatches = parent ? rerunIdentityMismatches(parent.results.identity, current) : [];
  if (mismatches.length > 0) {
    throw new CliError(rerunMismatchMessage(mismatches));
  }
}

/** Run the cases still open in the pack; every other case's earlier result stands. */
function rerunSelection(parent: RerunSource): RerunSelection {
  const caseIds = unitsToRun(selectCasesForRerun(parent.results.receipts));
  process.stderr.write(
    `Rerunning ${caseIds.legacy.size + caseIds.family.size} open cases; every other case keeps its earlier result.\n`
  );
  return {
    caseIds,
    previous: { legacy: parent.results.legacy, family: parent.results.family },
    startedAt: parent.results.runs[0]?.startedAt ?? "",
  };
}

function reviewEvidenceInput(manifest: string | undefined): ReviewEvidenceInput | undefined {
  return manifest === undefined
    ? undefined
    : { directory: dirname(resolve(manifest)), packets: readJsonFile(manifest, "Review evidence manifest") };
}

/** A client-only target provisions its own per-case client (sharing one peer, say); any other is loaded again. */
function clientTargetOption(adapter: TargetAdapter, targetPath: string) {
  return adapter.roles.length === 1 && adapter.roles.includes("client")
    ? { createClientTarget: adapter.createClientTarget?.bind(adapter) ?? (() => loadAdapter(targetPath)) }
    : {};
}

async function runTarget(values: ReturnType<typeof parseCli>["values"] & { target: string }): Promise<number> {
  checkRerunOptions(values);
  const { cases, diagnosticOnly, group, selectedCase, selectedCaseId } = runScope(values);
  if (values["evidence-pack"] !== undefined && (selectedCaseId !== undefined || diagnosticOnly)) {
    throw new CliError("Use a full run to write an evidence pack.");
  }
  const worksheets = readRunWorksheets({
    ...(values.pics !== undefined && { pics: values.pics }),
    ...(values.pixit !== undefined && { pixit: values.pixit }),
  });
  const { parent, identityOf } = packContext(values, worksheets);
  const originalPath = values["match-report"];
  const original =
    originalPath === undefined ? undefined : readJsonFile(originalPath, "Original shareable Core report");

  const { screen, answers, assessmentPaths } = assessmentInputs(values, selectedCaseId !== undefined);
  const paths = [
    values.json,
    values.markdown,
    values["requirements-json"],
    values["private-diagnostics"],
    ...assessmentPaths,
  ].filter((path) => path !== undefined);
  checkDestinations(paths, [
    values.target,
    ...worksheets.files,
    ...[values.statements, values["trust-root"], values.revocations, values.subject].filter(
      (path) => path !== undefined
    ),
    ...(values["review-evidence"] ? [values["review-evidence"]] : []),
    ...(originalPath === undefined ? [] : [originalPath]),
  ]);
  const spec = readSpecText();
  const targetPath = values.target;
  const privatePath = values["private-diagnostics"];
  const adapter = await loadPreparedTarget(targetPath, (candidate) => {
    verifyWorksheetTarget(worksheets, candidate);
    if (answers) {
      assertStatementSubject(
        answers,
        candidate.targetId,
        candidate.declarations?.subjectRevision ?? candidate.targetVersion
      );
    }
    if (selectedCase && !candidate.roles.includes(assertCaseScope(selectedCase))) {
      throw new CliError("The selected case does not match a role in this target configuration.");
    }
    // Before any case runs: a rerun continues one product, suite release and configuration, or none.
    verifyRerunIdentity(parent, identityOf(candidate));
  }).catch((error: unknown) => {
    // The default message names only words the suite owns; the cause itself goes to the private file.
    if (privatePath && error instanceof CliError && error.privateCause) {
      recordRunError(privatePath, error.cause);
    }
    throw error;
  });
  const identity = identityOf(adapter);
  // The diagnostic alone still compares an empty answer set with what the target's setup observed.
  const capabilityAnswers = worksheets.pics?.answers ?? (diagnosticOnly ? {} : undefined);
  const reviewEvidence = reviewEvidenceInput(values["review-evidence"]);
  const {
    report: diagnostics,
    assessment: observed,
    observations,
  } = await runAssessedSuite(
    adapter,
    cases,
    {
      ...(parent && { rerun: rerunSelection(parent) }),
      ...(group && { group }),
      ...(selectedCaseId && { selectedCaseId }),
      ...(capabilityAnswers && { capabilityAnswers }),
      ...(reviewEvidence ? { reviewEvidence } : {}),
      ...(originalPath === undefined ? {} : { verifyTarget: (target) => verifyRerunTarget(original, target) }),
      ...clientTargetOption(adapter, targetPath),
    },
    selectedCaseId === undefined
  ).catch((error: unknown) => executionFailure(error, values["private-diagnostics"]));
  const answered = observed && answers ? withStatementAnswers(observed, answers) : observed;
  const assessment = answered && screen ? screen(answered) : answered;
  if (reviewEvidence) {
    const artifacts = diagnostics.reviewEvidence.flatMap(({ evidenceFiles }) =>
      evidenceFiles.map(({ path }) => resolve(reviewEvidence.directory, path))
    );
    checkDestinations(paths, artifacts);
  }
  return writeRunOutputs(
    values,
    diagnostics,
    assessment,
    spec,
    candidateForRun(values["core-candidate"], diagnostics, observed),
    {
      identity,
      observations,
      ...(group && { group: group.ids }),
      ...(parent && { parent }),
      unscreenedAssessment: answered,
    }
  );
}

type RunValues = ReturnType<typeof parseCli>["values"];

function candidateForRun(
  candidateId: string | undefined,
  diagnostics: ConformanceReport,
  assessment: AssessmentReport | undefined
) {
  if (candidateId !== "490") {
    return;
  }
  return candidate490Report([
    ...diagnostics.requirements.flatMap((requirement) => requirement.cases),
    ...diagnostics.clauseCases,
    ...(assessment ? [...assessment.required, ...assessment.should, ...assessment.may] : []),
  ]);
}

type Candidate = ReturnType<typeof candidateForRun>;

/** Write the legacy report files the run was asked for. */
function writeDiagnosticReports(
  values: RunValues,
  report: ReturnType<typeof shareableReport>,
  diagnostics: ConformanceReport,
  requirements: ReturnType<typeof buildRequirementsReport> | undefined,
  candidate: Candidate,
  heading: string,
  markdown: string
): void {
  if (values.json) {
    writePrivateReport(values.json, `${JSON.stringify(attachCandidate490(report, candidate), null, 2)}\n`);
  }
  if (values["requirements-json"] && requirements) {
    writePrivateReport(values["requirements-json"], `${JSON.stringify(requirements, null, 2)}\n`);
  }
  if (values.markdown) {
    writePrivateReport(values.markdown, heading + markdown);
  }
  if (values["private-diagnostics"]) {
    const privateReport = { ...diagnostics, disclosure: "private-diagnostics" };
    writePrivateReport(values["private-diagnostics"], `${JSON.stringify(privateReport, null, 2)}\n`);
  }
}

/** Write the assessment report files the run was asked for. */
function writeAssessmentReports(
  values: RunValues,
  assessment: AssessmentReport | undefined,
  assessmentOptions: { readonly public: boolean },
  candidate: Candidate,
  heading: string
): void {
  if (assessment && values["assessment-json"]) {
    const assessmentJson = assessmentOptions.public ? publicAssessmentReport(assessment) : assessment;
    writePrivateReport(
      values["assessment-json"],
      `${JSON.stringify(attachCandidate490(assessmentJson, candidate), null, 2)}\n`
    );
  }
  if (assessment && values["assessment-markdown"]) {
    writePrivateReport(
      values["assessment-markdown"],
      heading + renderAssessmentMarkdown(assessment, assessmentOptions)
    );
  }
}

/** A failure in either report is a failure; complete means both are complete. */
function combinedExitCode(report: ReturnType<typeof shareableReport>, assessment: AssessmentReport | undefined) {
  return combineExitCodes(exitCodeFor(report), assessment?.exitCode ?? 0);
}

/** The pack for this run: public views, private results, and a manifest naming its configuration and parent. */
function writePack(
  directory: string,
  report: ReturnType<typeof shareableReport>,
  assessment: AssessmentReport,
  requirements: ReturnType<typeof buildRequirementsReport>,
  candidate: Candidate,
  heading: string,
  input: PackInput
): void {
  const { group, identity, observations, parent, unscreenedAssessment } = input;
  const runId = randomUUID();
  let receipts: PackResults["receipts"];
  try {
    const fresh = receiptsForRun(observations, runId);
    receipts = parent
      ? mergeRerunCaseReceipts(parent.results.receipts, fresh, parent.results.identity, identity)
      : fresh;
  } catch (cause) {
    throw new CliError(
      "The rerun did not produce a current result for every selected case, so nothing was written. Rerun with --private-diagnostics <new file> for detail.",
      { cause, privateCause: true }
    );
  }
  const exchanges = failureExchanges({ family: observations.family, legacy: observations.legacy, receipts });
  const results: PackResults = {
    format: RESULTS_FORMAT,
    identity,
    legacy: observations.legacy,
    family: privateFamilyResults(observations.family),
    ...(group && { group }),
    receipts,
    reviewEvidence: report.reviewEvidence.length > 0,
    runs: [
      ...(parent?.results.runs ?? []),
      {
        runId,
        startedAt: observations.startedAt,
        finishedAt: observations.finishedAt,
        timestampsFixed: observations.timestampsFixed,
      },
    ],
  };
  writeEvidencePack(
    directory,
    {
      mode: parent ? "rerun-failed" : group ? "group" : "full-suite",
      ...(group && { group }),
      suite: { name: report.suite.name, version: report.suite.version, sha256: report.suite.sha256 },
      spec: { sha256: report.spec.sha256, version: report.specVersion },
      run: { startedAt: report.run.startedAt, finishedAt: report.run.finishedAt },
      target: { id: report.target.id, version: report.target.version, roles: report.target.roles },
      configurationSha256: identity.configurationSha256 ?? "",
      ...(parent && { parent: { manifestSha256: parent.manifestSha256 } }),
      ...(identity.capabilityAnswers === undefined ? {} : { capabilityAnswers: identity.capabilityAnswers }),
    },
    {
      report: attachCandidate490(report, candidate),
      markdown: heading + renderMarkdown(report, { privateExchanges: exchangesByRecord(report.records, exchanges) }),
      assessment: attachCandidate490(publicAssessmentReport(assessment), candidate),
      requirements,
    },
    { results, assessment: unscreenedAssessment ?? assessment, exchanges }
  );
}

/** Write every requested report, print the run, and return the exit code. */
function writeRunOutputs(
  values: RunValues,
  diagnostics: ConformanceReport,
  assessment: AssessmentReport | undefined,
  spec: ReturnType<typeof readSpecText>,
  candidate: Candidate,
  packInput: PackInput
): number {
  const report = shareableReport(withAssessedRecords(diagnostics, assessment));
  const heading = candidate ? candidate490Heading(candidate) : "";
  const markdown = renderMarkdown(report);
  // Built before any file is written, so a failure here leaves no partial output.
  const pack = values["evidence-pack"];
  const requirements =
    values["requirements-json"] || pack !== undefined
      ? buildRequirementsReport(report, spec, undefined, assessment?.records)
      : undefined;
  const assessmentOptions = { public: values["assessment-public"] === true };

  if (pack !== undefined) {
    if (!(assessment && requirements)) {
      throw new CliError("The run did not produce a full assessment for the evidence pack.");
    }
    writePack(pack, report, assessment, requirements, candidate, heading, packInput);
  }

  writeDiagnosticReports(values, report, diagnostics, requirements, candidate, heading, markdown);
  writeAssessmentReports(values, assessment, assessmentOptions, candidate, heading);
  if (!values.quiet) {
    process.stdout.write(heading + renderRunOutput(report, markdown));
    if (assessment) {
      process.stdout.write(`\n${renderAssessmentText(assessment, assessmentOptions)}`);
    }
  }
  return combinedExitCode(report, assessment);
}

main()
  .then(
    (code) => {
      process.exitCode = code;
    },
    (error: unknown) => {
      if (isBootCredentialAdoptionError(error)) {
        process.stderr.write(`${error.message}\n`);
        process.exitCode = error.exitCode;
        return;
      }
      const reason =
        error instanceof CliError ||
        error instanceof GuidedStartError ||
        error instanceof WorksheetError ||
        error instanceof ReviewEvidenceError ||
        error instanceof ReportPathError ||
        error instanceof StatementAnswersError ||
        error instanceof SuitePublicationIdentityError
          ? error.message
          : "Conformance run failed. Check the command options, locked Core snapshot, and output paths.";
      process.stderr.write(`${reason}\n`);
      process.exitCode = 1;
    }
  )
  // A case stopped at its time limit may have left work running; do not wait for it once the reports are written.
  .finally(endAfterAbandonedCases);
