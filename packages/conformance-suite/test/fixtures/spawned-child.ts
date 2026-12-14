// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// How the caller's kit launch-script process tests name the child the script starts, and decide whether it still runs.
//
// The child cannot report its own PID: the script may kill it before it runs its first command, which a loaded
// machine makes likely. The PID comes from the script's side instead, at the moment it starts the child.

import { readFileSync } from "node:fs";

/**
 * Bash, run after sourcing the kit's launch script, that keeps the script's own spawn_detached and also writes the PID it
 * started (the `$!` that launch_server records) to `file` before the caller goes on.
 */
export function recordSpawnedPid(file: string): string {
  return `eval "real_$(declare -f spawn_detached)"
spawn_detached() { real_spawn_detached "$@"; printf '%s\\n' "$!" > "${file}"; }`;
}

/** The PID `recordSpawnedPid` wrote. */
export function spawnedPid(file: string): number {
  const pid = Number(readFileSync(file, "utf8").trim());
  if (!Number.isInteger(pid) || pid <= 1) {
    throw new Error(`${file} does not hold a child PID`);
  }
  return pid;
}

/**
 * Whether the process still runs. A zombie has ended: it waits only for its parent, here whatever adopted it after
 * the script's subshell exited, to collect its status.
 */
export function running(pid: number): boolean {
  let stat: string;
  try {
    stat = readFileSync(`/proc/${pid}/stat`, "utf8");
  } catch {
    return false;
  }
  const state = stat.slice(stat.lastIndexOf(")") + 2, stat.lastIndexOf(")") + 3);
  return state !== "Z" && state !== "X";
}
