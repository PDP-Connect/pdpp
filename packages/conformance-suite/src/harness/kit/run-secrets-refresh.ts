// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// A product that starts again may print new private values (a per-boot owner token, a new Account session). The run
// rewrites the instance's private context file on every start; this reads its `env` back into the kit run, so a route
// that names `${OWNER_TOKEN}` after a restart sends the product's current value, not the first boot's.

import { readFileSync } from "node:fs";
import type { KitRun } from "./kit-config.ts";

/** Replace the run's private values with the context file's `env`. Returns the names whose value changed. */
export function refreshRunSecrets(run: KitRun, contextFile: string | undefined, envFile: string | undefined = process.env.PDPP_ENV_FILE): readonly string[] {
  const secrets = run.secrets as Record<string, string>;
  const changed: string[] = [];
  const take = (env: unknown) => {
    if (env === null || typeof env !== "object" || Array.isArray(env)) return;
    for (const [name, value] of Object.entries(env)) {
      if (typeof value === "string" && secrets[name] !== value) {
        secrets[name] = value;
        if (!changed.includes(name)) changed.push(name);
      }
    }
  };
  const read = (file: string | undefined): unknown => {
    if (!file) return undefined;
    try {
      return JSON.parse(readFileSync(file, "utf8"));
    } catch {
      return undefined;
    }
  };
  take((read(contextFile) as { env?: unknown } | null | undefined)?.env);
  // The launcher's own env file (the names it printed on its last start): a verb that starts the product again rewrites it.
  take(read(envFile));
  return changed;
}
