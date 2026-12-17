// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { readFileSync } from "node:fs";
import type { LifecycleDeployment } from "@pdpp/conformance-suite";

type DeclaredBuild = NonNullable<LifecycleDeployment["declaredBuild"]>;

const COMMIT = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/u;

/**
 * The Personal Server build this run declares it measured: the commit and dirty flag run.sh pinned in
 * RUNDIR/subject-pins.json (scripts/subject-pins.mjs, components.personalServer), computed from the tree the server is
 * booted from, never from the server. Undefined when the run wrote no pins or they do not name one: the suite then
 * leaves a pass that needs it not run.
 */
export function declaredBuildFrom(pinsPath: string | undefined): DeclaredBuild | undefined {
  if (!pinsPath) return undefined;
  let pins: unknown;
  try {
    pins = JSON.parse(readFileSync(pinsPath, "utf8"));
  } catch {
    return undefined;
  }
  const ps = (pins as { components?: { personalServer?: { commit?: unknown; dirty?: unknown } } } | null)?.components
    ?.personalServer;
  if (typeof ps?.commit !== "string" || !COMMIT.test(ps.commit) || typeof ps.dirty !== "boolean") return undefined;
  return { commit: ps.commit, dirty: ps.dirty };
}
