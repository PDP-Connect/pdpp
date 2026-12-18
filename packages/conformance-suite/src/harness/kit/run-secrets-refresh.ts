// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// A product that starts again may print new private values (a per-boot owner token, a new Account session). The run
// rewrites the instance's private context file on every start; this reads its `env` back into the kit run, so a route
// that names `${OWNER_TOKEN}` after a restart sends the product's current value, not the first boot's.

import { readFileSync } from "node:fs";
import type { KitRun } from "./kit-config.ts";

/** Replace the run's private values with the context file's `env`. Returns the names whose value changed. */
export function refreshRunSecrets(run: KitRun, contextFile: string | undefined): readonly string[] {
  if (!contextFile) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(contextFile, "utf8"));
  } catch {
    return [];
  }
  const env = (parsed as { env?: unknown } | null)?.env;
  if (env === null || typeof env !== "object" || Array.isArray(env)) return [];
  const secrets = run.secrets as Record<string, string>;
  const changed: string[] = [];
  for (const [name, value] of Object.entries(env)) {
    if (typeof value === "string" && secrets[name] !== value) {
      secrets[name] = value;
      changed.push(name);
    }
  }
  return changed;
}
