// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { existsSync, mkdtempSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";

export class ReportPathError extends Error {}

function reportFilePath(path: string): string {
  // A final symlink is replaced by rename. Directory symlinks alias the output.
  const absolute = resolve(path);
  return join(realpathSync(dirname(absolute)), basename(absolute));
}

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

export function checkDestinations(paths: readonly string[], inputs: readonly string[]): void {
  const destinations = new Set(paths.map(reportFilePath));
  const aliasesInput = inputs.some(
    (path) => destinations.has(reportFilePath(path)) || (existsSync(path) && destinations.has(realpathSync(path)))
  );
  if (destinations.size !== paths.length || aliasesInput) {
    throw new ReportPathError("Report destinations must be distinct from each other and from inputs.");
  }
}
