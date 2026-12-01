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
import { renderMarkdown } from "./report/markdown.ts";
import { buildRequirementsReport, readSpecText } from "./report/requirements.ts";
import { exitCodeFor } from "./report/result.ts";
import type { ReviewEvidenceInput } from "./report/review-evidence.ts";
import { ReviewEvidenceError } from "./report/review-evidence.ts";
import { shareableReport } from "./report/shareable.ts";
import { ALL_CASES, runSuite } from "./suite.ts";
import type { HttpTargetConfig } from "./targets/http-target.ts";
import { httpTargetFromConfig } from "./targets/http-target.ts";
import { ReferenceTargetAdapter } from "./targets/reference-adapter.ts";
import type { ReferenceAsConfig } from "./targets/reference-as-adapter.ts";
import { ReferenceAsAdapter } from "./targets/reference-as-adapter.ts";

const USAGE = `pdpp-conformance --target <reference|config.json|module-path> [options]

Options:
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
      throw new CliError("A target configuration environment variable is unset. Check the configuration placeholders.");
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

async function main(): Promise<number> {
  const { values } = parseArgs({
    options: {
      target: { type: "string" },
      json: { type: "string" },
      markdown: { type: "string" },
      "requirements-json": { type: "string" },
      "review-evidence": { type: "string" },
      "private-diagnostics": { type: "string" },
      quiet: { type: "boolean", default: false },
      help: { type: "boolean", default: false },
    },
  });

  if (values.help || !values.target) {
    process.stdout.write(USAGE);
    return values.help ? 0 : 1;
  }

  const spec = readSpecText();
  const adapter = await loadAdapter(values.target);
  const manifest = values["review-evidence"];
  const reviewEvidence: ReviewEvidenceInput | undefined =
    manifest === undefined
      ? undefined
      : {
          directory: dirname(resolve(manifest)),
          packets: readJsonFile(manifest, "Review evidence manifest"),
        };
  const diagnostics = await runSuite(adapter, ALL_CASES, reviewEvidence ? { reviewEvidence } : {}).catch(
    (error: unknown) => {
      if (error instanceof ReviewEvidenceError) {
        throw error;
      }
      throw new CliError("The target adapter or suite failed before it could produce a report.", { cause: error });
    }
  );
  const paths = [values.json, values.markdown, values["requirements-json"], values["private-diagnostics"]].filter(
    (path) => path !== undefined
  );
  const destinations = new Set(paths.map(reportFilePath));
  const inputs = [resolve(values.target)];
  if (manifest !== undefined && reviewEvidence) {
    inputs.push(
      resolve(manifest),
      ...diagnostics.reviewEvidence.flatMap(({ evidenceFiles }) =>
        evidenceFiles.map(({ path }) => resolve(reviewEvidence.directory, path))
      )
    );
  }
  const aliasesInput = inputs.some(
    (path) => destinations.has(reportFilePath(path)) || (existsSync(path) && destinations.has(realpathSync(path)))
  );
  if (destinations.size !== paths.length || aliasesInput) {
    throw new CliError("Report destinations must be distinct from each other and from inputs.");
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
    process.stdout.write(markdown);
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
