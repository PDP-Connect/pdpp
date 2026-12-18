// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import {
  existsSync,
  lstatSync,
  mkdtempSync,
  readlinkSync,
  realpathSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { basename, dirname, join, resolve } from "node:path";

export class ReportPathError extends Error {}

function reportFilePath(path: string): string {
  // A final symlink is replaced by rename. Directory symlinks alias the output.
  const absolute = resolve(path);
  return join(realpathSync(dirname(absolute)), basename(absolute));
}

function inputPath(path: string): string {
  const absolute = resolve(path);
  try {
    const info = lstatSync(absolute);
    if (info.isSymbolicLink()) {
      const target = readlinkSync(absolute);
      const resolvedTarget = resolve(dirname(absolute), target);
      return existsSync(resolvedTarget) ? realpathSync(resolvedTarget) : resolvedTarget;
    }
    return realpathSync(absolute);
  } catch {
    return absolute;
  }
}

// Preserve the platform defaults; inject case sensitivity for portable validation.
const PLATFORM_CASE_SENSITIVE = process.platform !== "win32" && process.platform !== "darwin";

export function writePrivateReport(path: string, contents: string): void {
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

export function checkDestinations(
  paths: readonly string[],
  inputs: readonly string[],
  { caseSensitive = PLATFORM_CASE_SENSITIVE }: { readonly caseSensitive?: boolean } = {}
): void {
  const comparisonPath = (path: string) => (caseSensitive ? path : path.toLocaleLowerCase("en-US"));
  const destinations = new Set(paths.map((path) => comparisonPath(reportFilePath(path))));
  const aliasesInput = inputs.some(
    (path) =>
      destinations.has(comparisonPath(reportFilePath(path))) || destinations.has(comparisonPath(inputPath(path)))
  );
  if (destinations.size !== paths.length || aliasesInput) {
    throw new ReportPathError("Report destinations must be distinct from each other and from inputs.");
  }
}
