#!/usr/bin/env node
// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { readFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { checkDestinations, ReportPathError, writePrivateReport } from "./report/local-files.ts";
import { isObject } from "./source/declaration.ts";
import { runSourceSuite, sourceReportPins } from "./source/runner.ts";
import type { SourceTarget } from "./source/target.ts";
import { parseSourceTarget } from "./source/target.ts";

const usage = `pnpm --filter @pdpp/conformance-suite conformance:source --target <manifest.json> --allow-target-reads

--allow-target-reads confirms permission to make read-only requests to every
address in the manifest, using only synthetic or explicitly consenting data.
Set PDPP_SOURCE_OWNER_TOKEN in the environment for full owner reads.
The JSON report is printed to stdout unless --json <new-file> is supplied.
--match-report <original-source-report.json> checks the original's suite, Core
revision and Source target, then refuses with exit 2 before any read: an exact
rerun needs an observed immutable deployment revision, and a manifest declares
only one. Run again with --json <new-file> to produce a report to compare.
Exit codes are 0 (observations passed),
1 (a check failed) and 2 (incomplete evidence or invalid run configuration).
`;

const exitCodes = { pass: 0, fail: 1, "not-tested": 2 };

interface CliOutput {
  stderr: (message: string) => void;
  stdout: (message: string) => void;
}

function sourceRerunError(originalPath: string, target: SourceTarget): string | undefined {
  let original: unknown;
  try {
    original = JSON.parse(readFileSync(originalPath, "utf8"));
  } catch {
    return "Provide a readable original Source report JSON file.";
  }
  if (!(isObject(original) && original.suite === "source")) {
    return "Use an original report produced by the Source suite.";
  }
  const expected = sourceReportPins(target);
  if (
    original.protocol_version !== expected.protocol_version ||
    original.spec_sha256 !== expected.spec_sha256 ||
    original.suite_sha256 !== expected.suite_sha256 ||
    original.suite_version !== expected.suite_version
  ) {
    return "The original report uses a different suite or Core revision.";
  }
  if (Object.entries(expected).some(([field, value]) => original[field] !== value)) {
    return "The original report identifies a different Source target. Use the original manifest.";
  }
  return "Exact reruns require an observed immutable deployment revision; this Source target has only a manifest-declared revision.";
}

function sourceOutputError(targetPath: string, reportPath?: string, originalPath?: string): string | undefined {
  if (originalPath !== undefined && !reportPath) {
    return "Use --json <new-file> with --match-report to preserve the original.";
  }
  if (reportPath) {
    try {
      checkDestinations([reportPath], originalPath === undefined ? [targetPath] : [targetPath, originalPath]);
    } catch (error) {
      return error instanceof ReportPathError ? error.message : "Check the local Source report paths.";
    }
  }
  return undefined;
}

export async function runSourceCli(argv: string[], token: string | undefined, output: CliOutput): Promise<number> {
  let args: ReturnType<typeof parseArgs>["values"];
  try {
    ({ values: args } = parseArgs({
      args: argv,
      options: {
        target: { type: "string" },
        "allow-target-reads": { type: "boolean" },
        json: { type: "string" },
        "match-report": { type: "string" },
        help: { type: "boolean", short: "h" },
      },
    }));
  } catch {
    output.stderr(usage);
    return 2;
  }
  if (args.help) {
    output.stdout(usage);
    return 0;
  }
  if (typeof args.target !== "string" || args["allow-target-reads"] !== true) {
    output.stderr(usage);
    return 2;
  }

  let manifest: unknown;
  try {
    manifest = JSON.parse(readFileSync(args.target, "utf-8"));
  } catch {
    output.stderr("Provide a readable JSON source target manifest.\n");
    return 2;
  }
  let target: ReturnType<typeof parseSourceTarget>;
  try {
    target = parseSourceTarget(manifest);
  } catch (error) {
    output.stderr(`${error instanceof Error ? error.message : "Invalid source target manifest."}\n`);
    return 2;
  }

  const originalPath = typeof args["match-report"] === "string" ? args["match-report"] : undefined;
  const reportPath = typeof args.json === "string" ? args.json : undefined;
  const pathError = sourceOutputError(args.target, reportPath, originalPath);
  const mismatch = pathError ?? (originalPath === undefined ? undefined : sourceRerunError(originalPath, target));
  if (mismatch) {
    output.stderr(`${mismatch}\n`);
    return 2;
  }

  const report = await runSourceSuite(target, token);
  const contents = `${JSON.stringify(report, null, 2)}\n`;
  if (reportPath) {
    try {
      writePrivateReport(reportPath, contents);
    } catch {
      output.stderr("Could not write the Source report. Check the output file path and permissions.\n");
      // The run already has its verdict: print it, and never turn a failed check into incomplete evidence.
      output.stdout(contents);
      return report.status === "fail" ? exitCodes.fail : 2;
    }
  } else {
    output.stdout(contents);
  }
  return exitCodes[report.status];
}

if (import.meta.main) {
  runSourceCli(process.argv.slice(2), process.env.PDPP_SOURCE_OWNER_TOKEN, {
    stdout: (message) => process.stdout.write(message),
    stderr: (message) => process.stderr.write(message),
  }).then(
    (status) => {
      process.exitCode = status;
    },
    () => {
      process.stderr.write("Source run stopped before it could produce a report.\n");
      process.exitCode = 2;
    }
  );
}
