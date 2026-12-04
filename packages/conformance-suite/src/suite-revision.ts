// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

/** The Git revision of the suite checkout that ran. `revision` is null outside a checkout. */
export interface SuiteRevision {
  /**
   * True when suite code differs from `revision`: a changed or new file under the package, outside `targets/`.
   * Null when the suite did not run from a Git checkout, so cleanliness is unknown, not clean.
   */
  readonly dirty: boolean | null;
  /** The full commit of HEAD, or null when the suite does not run from a Git checkout. */
  readonly revision: string | null;
}

const PACKAGE_DIRECTORY = fileURLToPath(new URL("..", import.meta.url));

function git(directory: string, args: readonly string[]): string {
  return execFileSync("git", ["-C", directory, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
}

/**
 * Name the suite code a run used, taken from Git at run time. A report written under `targets/` is
 * an output of a run, not suite code, so regenerating one does not make the next run dirty.
 */
export function readSuiteRevision(directory: string = PACKAGE_DIRECTORY): SuiteRevision {
  try {
    const revision = git(directory, ["rev-parse", "HEAD"]).trim();
    const changed = git(directory, [
      "status",
      "--porcelain",
      "--untracked-files=all",
      "--",
      ".",
      ":(exclude)targets",
    ]).trim();
    return { revision, dirty: changed !== "" };
  } catch {
    return { revision: null, dirty: null };
  }
}
