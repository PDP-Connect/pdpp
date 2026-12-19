// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// A product that starts again may print new private values (a per-boot owner token, a new Account session). The run
// rewrites the instance's private context file on every start; this reads its `env` back into the kit run, so a route
// that names `${OWNER_TOKEN}` after a restart sends the product's current value, not the first boot's.

import { createHash } from "node:crypto";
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

const fingerprint = (value: unknown): string => (typeof value === "string" && value !== "" ? createHash("sha256").update(value).digest("hex").slice(0, 8) : "none");

/**
 * Where a refused owner credential stands, without printing it: for each name the run, its context file and the launcher's
 * env file hold, the first 8 hex digits of the value's SHA-256. A refusal that names it says whether the credential the
 * run sent is the one the launcher last wrote (a stale value) or the product refused the current one.
 */
export function describeCredentialState(run: KitRun, contextFile: string | undefined, envFile: string | undefined = process.env.PDPP_ENV_FILE): string {
  const read = (file: string | undefined): Record<string, unknown> | undefined => {
    if (!file) return undefined;
    try {
      const parsed = JSON.parse(readFileSync(file, "utf8")) as unknown;
      return parsed !== null && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : undefined;
    } catch {
      return undefined;
    }
  };
  const context = (read(contextFile)?.env ?? undefined) as Record<string, unknown> | undefined;
  const env = read(envFile);
  const names = Object.keys(run.secrets).filter((name) => /TOKEN/u.test(name));
  const part = (label: string, held: Record<string, unknown> | undefined, file: string | undefined) => (held === undefined ? `${label}: ${file ? "unreadable" : "not set"}` : `${label}: ${names.map((name) => `${name}=${fingerprint(held[name])}`).join(" ")}`);
  return `credentials held by the run: ${names.map((name) => `${name}=${fingerprint(run.secrets[name])}`).join(" ")}; ${part("context file", context, contextFile)}; ${part("launcher env file", env, envFile)}`;
}
