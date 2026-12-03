#!/usr/bin/env node
// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The suite runner CLI.
//
// A target is supplied as a module path exporting a default TargetAdapter
// factory, which is what keeps the suite black-box: the CLI never knows what it
// is testing beyond the contract. `--target reference` runs the bundled
// in-process reference target, which is how the suite demonstrates itself.
//
import { existsSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";

import type { TargetAdapter } from "./harness/adapter.ts";
import { rolePlan } from "./plan.ts";
import { inspectReportClassification } from "./report/classification.ts";
import { renderMarkdown } from "./report/markdown.ts";
import { buildRequirementsReport, readSpecText } from "./report/requirements.ts";
import type { ConformanceReport } from "./report/result.ts";
import { assertCaseScope, exitCodeFor, validateTargetRoles } from "./report/result.ts";
import type { ReviewEvidenceInput } from "./report/review-evidence.ts";
import { ReviewEvidenceError } from "./report/review-evidence.ts";
import { assertRerunTarget, shareableReport } from "./report/shareable.ts";
import { isCoreRole, SPEC_SOURCE } from "./requirements/catalog.ts";
import { ALL_CASES, runSuite } from "./suite.ts";
import { SUITE_SHA256 } from "./suite-identity.ts";
import type { HttpTargetConfig } from "./targets/http-target.ts";
import { httpTargetFromConfig } from "./targets/http-target.ts";
import { ReferenceTargetAdapter } from "./targets/reference-adapter.ts";
import type { ReferenceAsConfig } from "./targets/reference-as-adapter.ts";
import { ReferenceAsAdapter } from "./targets/reference-as-adapter.ts";

const USAGE = `pdpp-conformance --target <reference|config.json|module-path> [options]

Options:
  --check-classification <report.json>
                     Check the publisher's §9.4 and §9.5 assertion classifications offline.
  --plan <role>      Print the case and obligation inventory without opening a target.
                     Use client, authorization-server or resource-server.
  --check-target <role>
                     Validate local target configuration and role before running cases.
                     Requires --target. A module factory can start resources when loaded.
  --case <id>        Rerun one case against the selected target. Other evidence stays incomplete.
  --match-report <path>
                     Check the target against an earlier shareable Core report before cases run.
                     Reproduce the same target and fixture. After a repair, run the new build separately.
  --target <t>       One of:
                       "reference"  the bundled in-process target (self-test)
                       a .json path  an HTTP target config (see README)
                       a module path whose default export returns a TargetAdapter
  --json <path>      Write the machine-readable report to this path.
  --markdown <path>  Write the human-readable report to this path.
  --requirements-json <path>
                     Write one machine-readable result per spec clause (MUST and SHOULD).
  --review-evidence <path>
                     Verify a JSON review manifest and its relative artifacts.
  --private-diagnostics <path>
                     Write raw case evidence and target metadata to a private JSON file.
  --quiet            Do not print the markdown report to stdout.

Exit codes:
  0  Every applicable MUST passed executable cases.
  1  A MUST failed a case or human review, or the suite could not produce a report.
  2  Executable evidence is incomplete and no MUST finding failed.
See REVIEW.md for the review manifest format and assessment instructions.
`;

/**
 * A whole-string `${ENV_VAR}` placeholder. Anchored so a config value that merely
 * contains the syntax is left alone rather than partially substituted.
 */
const ENV_PLACEHOLDER = /^\$\{(?<name>[A-Z0-9_]+)\}$/u;

class CliError extends Error {}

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
  if (target === "reference") {
    return new ReferenceTargetAdapter();
  }
  // A JSON config describes a real server over HTTP, so pointing the suite at a
  // deployment is a config change rather than a code change.
  if (target.endsWith(".json")) {
    const parsed = resolveEnvPlaceholders(readJsonFile(target, "Target configuration")) as { kind?: string };
    // A config naming an authorization server drives the real consent journey,
    // so the grant-shape cases can run instead of skipping.
    if (parsed.kind === "reference-as") {
      return new ReferenceAsAdapter(parsed as unknown as ReferenceAsConfig);
    }
    return httpTargetFromConfig(parsed as unknown as HttpTargetConfig);
  }
  try {
    const module = (await import(pathToFileURL(resolve(target)).href)) as {
      default?: () => TargetAdapter | Promise<TargetAdapter>;
    };
    if (typeof module.default === "function") {
      return await module.default();
    }
  } catch (cause) {
    throw new CliError("Could not initialize the target adapter module.", { cause });
  }
  throw new CliError("Target adapter module must default-export a function returning a TargetAdapter.");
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
  process.stdout.write(`${JSON.stringify({ roles: adapter.roles, arrangement, casesRun: 0 })}\n`);
  return 0;
}

function reportFilePath(path: string): string {
  // A final symlink is replaced by rename. Directory symlinks alias the output.
  const absolute = resolve(path);
  return join(realpathSync(dirname(absolute)), basename(absolute));
}

function writePrivateReport(path: string, contents: string): void {
  const destination = reportFilePath(path);
  const directory = mkdtempSync(join(dirname(destination), ".pdpp-report-"));
  try {
    const file = join(directory, "report");
    writeFileSync(file, contents, { mode: 0o600 });
    renameSync(file, destination);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

function checkDestinations(paths: readonly string[], inputs: readonly string[]): void {
  const destinations = new Set(paths.map(reportFilePath));
  const aliasesInput = inputs.some(
    (path) => destinations.has(reportFilePath(path)) || (existsSync(path) && destinations.has(realpathSync(path)))
  );
  if (destinations.size !== paths.length || aliasesInput) {
    throw new CliError("Report destinations must be distinct from each other and from inputs.");
  }
}

function executionFailure(error: unknown, privatePath?: string): never {
  if (error instanceof CliError || error instanceof ReviewEvidenceError) {
    throw error;
  }
  if (privatePath) {
    // On failure a report may never have validated its input artifacts. Only
    // create a new file. An existing input, symlink or prior run is preserved.
    const message = error instanceof Error ? (error.stack ?? error.message) : String(error);
    try {
      writeFileSync(privatePath, JSON.stringify({ disclosure: "private-diagnostics", status: "run-error", message }), {
        flag: "wx",
        mode: 0o600,
      });
    } catch (cause) {
      throw new CliError("The suite failed and could not create the private diagnostic file. Use a new file path.", {
        cause,
      });
    }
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

function renderRunOutput(report: ReturnType<typeof shareableReport>, markdown: string): string {
  if (!report.run.selectedCaseId) {
    return markdown;
  }
  const [result] = report.requirements.flatMap((row) => row.cases).concat(report.clauseCases);
  if (!result) {
    return markdown;
  }
  return `${result.outcome.toUpperCase()} ${result.caseId}\nThis run covers one case. Other checks were outside this run.\n`;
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

function verifyRerunTarget(original: unknown, target: ConformanceReport["target"]): void {
  try {
    const { fixturePinned } = assertRerunTarget(original, {
      suiteSha256: SUITE_SHA256,
      specSha256: SPEC_SOURCE.sha256,
      target,
    });
    if (!fixturePinned) {
      process.stderr.write("The earlier report has no deployment or fixture pins. Verify them separately.\n");
    }
  } catch (cause) {
    throw new CliError(cause instanceof Error ? cause.message : "The rerun target did not match.", { cause });
  }
}

function parseCli() {
  return parseArgs({
    options: {
      target: { type: "string" },
      case: { type: "string" },
      "match-report": { type: "string" },
      plan: { type: "string" },
      "check-target": { type: "string" },
      "check-classification": { type: "string" },
      json: { type: "string" },
      markdown: { type: "string" },
      "requirements-json": { type: "string" },
      "review-evidence": { type: "string" },
      "private-diagnostics": { type: "string" },
      quiet: { type: "boolean", default: false },
      help: { type: "boolean", default: false },
    },
  });
}

async function main(): Promise<number> {
  const { values } = parseCli();
  if (values.help) {
    process.stdout.write(USAGE);
    return 0;
  }
  if (values["check-target"] !== undefined) {
    return checkTarget(values.target, values["check-target"], Object.keys(values));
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

async function runTarget(values: ReturnType<typeof parseCli>["values"] & { target: string }): Promise<number> {
  const selectedCase = selectCase(values.case, values["review-evidence"]);
  const originalPath = values["match-report"];
  const original =
    originalPath === undefined ? undefined : readJsonFile(originalPath, "Original shareable Core report");

  const paths = [values.json, values.markdown, values["requirements-json"], values["private-diagnostics"]].filter(
    (path) => path !== undefined
  );
  checkDestinations(paths, [
    values.target,
    ...(values["review-evidence"] ? [values["review-evidence"]] : []),
    ...(originalPath === undefined ? [] : [originalPath]),
  ]);
  const spec = readSpecText();
  const targetPath = values.target;
  const adapter = await loadPreparedTarget(targetPath, (candidate) => {
    if (selectedCase && !candidate.roles.includes(assertCaseScope(selectedCase))) {
      throw new CliError("The selected case does not match a role in this target configuration.");
    }
  });
  const manifest = values["review-evidence"];
  const reviewEvidence: ReviewEvidenceInput | undefined =
    manifest === undefined
      ? undefined
      : {
          directory: dirname(resolve(manifest)),
          packets: readJsonFile(manifest, "Review evidence manifest"),
        };
  const diagnostics = await runSuite(adapter, selectedCase ? [selectedCase] : ALL_CASES, {
    ...(selectedCase ? { selectedCaseId: selectedCase.caseId } : {}),
    ...(reviewEvidence ? { reviewEvidence } : {}),
    ...(originalPath === undefined ? {} : { verifyTarget: (target) => verifyRerunTarget(original, target) }),
    ...(adapter.roles.length === 1 && adapter.roles.includes("client")
      ? { createClientTarget: () => loadAdapter(targetPath) }
      : {}),
  }).catch((error: unknown) => executionFailure(error, values["private-diagnostics"]));
  if (reviewEvidence) {
    const artifacts = diagnostics.reviewEvidence.flatMap(({ evidenceFiles }) =>
      evidenceFiles.map(({ path }) => resolve(reviewEvidence.directory, path))
    );
    checkDestinations(paths, artifacts);
  }
  const report = shareableReport(diagnostics);
  const markdown = renderMarkdown(report);
  const requirements = values["requirements-json"] ? buildRequirementsReport(report, spec) : undefined;

  if (values.json) {
    writePrivateReport(values.json, `${JSON.stringify(report, null, 2)}\n`);
  }
  if (values["requirements-json"] && requirements) {
    writePrivateReport(values["requirements-json"], `${JSON.stringify(requirements, null, 2)}\n`);
  }
  if (values.markdown) {
    writePrivateReport(values.markdown, markdown);
  }
  if (values["private-diagnostics"]) {
    const privateReport = { ...diagnostics, disclosure: "private-diagnostics" };
    writePrivateReport(values["private-diagnostics"], `${JSON.stringify(privateReport, null, 2)}\n`);
  }
  if (!values.quiet) {
    process.stdout.write(renderRunOutput(report, markdown));
  }

  return exitCodeFor(report);
}

main().then(
  (code) => {
    process.exitCode = code;
  },
  (error: unknown) => {
    const reason =
      error instanceof CliError || error instanceof ReviewEvidenceError
        ? error.message
        : "Conformance run failed. Check the command options, locked Core snapshot, and output paths.";
    process.stderr.write(`${reason}\n`);
    process.exitCode = 1;
  }
);
