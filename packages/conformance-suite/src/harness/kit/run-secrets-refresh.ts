// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// A product that starts again may print new private values (a per-boot owner token, a new owner session). The run
// rewrites the instance's private context file on every start; this reads its `env` back into the kit run, so a route
// that names `${OWNER_TOKEN}` after a restart sends the product's current value, not the first boot's.

import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import type { KitRun } from "./kit-config.ts";

const adoptedGenerations = new WeakMap<KitRun, number>();

export const adoptedBootGeneration = (run: KitRun): number | undefined => adoptedGenerations.get(run);

const object = (value: unknown): Record<string, unknown> | undefined =>
  value !== null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : undefined;

function read(file: string | undefined): Record<string, unknown> | undefined {
  if (!file) return undefined;
  try { return object(JSON.parse(readFileSync(file, "utf8"))); } catch { return undefined; }
}

/**
 * Adopt the current boot's credential snapshot: the runner's filtered, atomic context file when the run has one,
 * else the launcher's env file (the older/no-context path). Either snapshot is authoritative, so a name the new
 * boot no longer gives is deleted, never kept from the previous boot. A named snapshot that cannot be read after
 * a boot is a runner failure (the caller turns it into the exit-70 path), never silent stale values; only having
 * no snapshot source at all returns no change, and adoption callers must refuse that case themselves.
 */
export function refreshRunSecrets(run: KitRun, contextFile: string | undefined, envFile: string | undefined = process.env.PDPP_ENV_FILE): readonly string[] {
  const context = read(contextFile);
  const env = contextFile === undefined ? read(envFile) : object(context?.env);
  if (!env) {
    if (contextFile !== undefined) throw new Error("the suite's private product context could not be read after the product booted again");
    if (envFile) throw new Error("the launcher env file could not be read after the product booted again");
    return [];
  }
  const secrets = run.secrets as Record<string, string>;
  const changed: string[] = [];
  for (const name of Object.keys(secrets)) {
    if (!Object.hasOwn(env, name) || typeof env[name] !== "string") {
      delete secrets[name];
      changed.push(name);
    }
  }
  for (const [name, value] of Object.entries(env)) {
    if (typeof value === "string" && secrets[name] !== value) {
      secrets[name] = value;
      changed.push(name);
    }
  }
  const generation = context?.bootRevision;
  if (typeof generation === "number" && Number.isSafeInteger(generation) && generation >= 0) {
    adoptedGenerations.set(run, generation);
  } else {
    adoptedGenerations.delete(run);
  }
  return changed;
}

const fingerprint = (value: unknown): string => (typeof value === "string" && value !== "" ? createHash("sha256").update(value).digest("hex").slice(0, 8) : "none");

/**
 * Where a refused owner credential stands, without printing it: for each name the run, its context file and the launcher's
 * env file hold, the first 8 hex digits of the value's SHA-256. A refusal that names it says whether the credential the
 * run sent is the one the launcher last wrote (a stale value) or the product refused the current one.
 */
export function describeCredentialState(run: KitRun, contextFile: string | undefined, envFile: string | undefined = process.env.PDPP_ENV_FILE): string {
  const context = (read(contextFile)?.env ?? undefined) as Record<string, unknown> | undefined;
  const env = read(envFile);
  const names = Object.keys(run.secrets).filter((name) => /TOKEN/u.test(name));
  const part = (label: string, held: Record<string, unknown> | undefined, file: string | undefined) => (held === undefined ? `${label}: ${file ? "unreadable" : "not set"}` : `${label}: ${names.map((name) => `${name}=${fingerprint(held[name])}`).join(" ")}`);
  return `credentials held by the run: ${names.map((name) => `${name}=${fingerprint(run.secrets[name])}`).join(" ")}; ${part("context file", context, contextFile)}; ${part("launcher env file", env, envFile)}`;
}
