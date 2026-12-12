// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The target adapter a kit's target.json describes. With no `adapterModule` the adapter is the suite's generic HTTP
// one, built from target.json alone: the kit has no TypeScript. `adapterModule` exists only while the kit still holds
// legacy adapter code (until block B11); the module is loaded exactly as `--target <module>` loads it.
// biome-ignore-all lint/complexity/noExcessiveCognitiveComplexity: a port of the shell runners; the style rule is not about behaviour.
// biome-ignore-all lint/complexity/noForEach: a port of the shell runners; the style rule is not about behaviour.
// biome-ignore-all lint/performance/noAwaitInLoops: a port of the shell runners; the style rule is not about behaviour.
// biome-ignore-all lint/performance/useTopLevelRegex: a port of the shell runners; the style rule is not about behaviour.
// biome-ignore-all lint/style/noExcessiveClassesPerFile: a port of the shell runners; the style rule is not about behaviour.
// biome-ignore-all lint/style/noIncrementDecrement: a port of the shell runners; the style rule is not about behaviour.
// biome-ignore-all lint/style/noNestedTernary: a port of the shell runners; the style rule is not about behaviour.
// biome-ignore-all lint/style/useDestructuring: a port of the shell runners; the style rule is not about behaviour.
// biome-ignore-all lint/style/useErrorCause: a port of the shell runners; the style rule is not about behaviour.
// biome-ignore-all lint/style/useNamedCaptureGroup: a port of the shell runners; the style rule is not about behaviour.
// biome-ignore-all lint/style/useTemplate: a port of the shell runners; the style rule is not about behaviour.
// biome-ignore-all lint/suspicious/noExplicitAny: a port of the shell runners; the style rule is not about behaviour.
// biome-ignore-all lint/suspicious/noReturnAssign: a port of the shell runners; the style rule is not about behaviour.
// biome-ignore-all lint/suspicious/noThenProperty: a port of the shell runners; the style rule is not about behaviour.
// biome-ignore-all lint/suspicious/useArraySortCompare: a port of the shell runners; the style rule is not about behaviour.
// biome-ignore-all lint/suspicious/useIterableCallbackReturn: a port of the shell runners; the style rule is not about behaviour.

import { realpathSync } from "node:fs";
import { dirname, isAbsolute, relative, resolve, sep } from "node:path";
import { pathToFileURL } from "node:url";
import type { TargetAdapter, TargetCapabilities } from "../harness/adapter.ts";
import type { Role } from "../requirements/catalog.ts";
import { httpTargetFromConfig } from "../targets/http-target.ts";
import { loadKitTarget, readKitJson, resolveEnvRefs } from "./target-config.ts";

const text = (value: unknown): string => (typeof value === "string" ? value : "");

/** True when a parsed JSON file is a kit target.json rather than the older HTTP target config. */
export function isKitTarget(value: unknown): boolean {
  return value !== null && typeof value === "object" && "discoveryUrl" in value;
}

/** Set by `run --legacy-adapter-module`: the only way a kit's own TypeScript adapter is loaded. */
export const ALLOW_ADAPTER_MODULE_ENV = "PDPP_CONFORMANCE_ALLOW_ADAPTER_MODULE";
/** Set by `run` when it allows a legacy module, for the child to check the same kit boundary. */
export const KIT_DIR_ENV = "PDPP_CONFORMANCE_KIT_DIR";
/** Set by `run`: the kit's answers.json, from which the generic adapter reads the capability answers. */
export const ANSWERS_FILE_ENV = "PDPP_CONFORMANCE_ANSWERS";

/** The capability flags of `TargetCapabilities`, each answered as `capability:<name>` in answers.json. */
const REQUIRED_CAPABILITIES = [
  "incrementalSync",
  "ownerTokens",
  "selfExport",
  "separatedDeployment",
  "singleUseGrants",
  "views",
] as const;
const OPTIONAL_CAPABILITIES = ["blobs", "refreshTokens"] as const;
/** Answer keys the generic adapter reads; any other answer is reported unused by `run`. */
export const CAPABILITY_ANSWER_KEYS: readonly string[] = [...REQUIRED_CAPABILITIES, ...OPTIONAL_CAPABILITIES].map(
  (name) => `capability:${name}`
);

function readCapabilities(env: NodeJS.ProcessEnv): TargetCapabilities {
  const file = env[ANSWERS_FILE_ENV];
  if (!file) {
    throw new Error(
      `The generic adapter takes its capability answers from answers.json (run sets ${ANSWERS_FILE_ENV}); none was given.`
    );
  }
  const answers = readKitJson("answers", file) as Record<string, unknown>;
  const flags: Record<string, boolean> = {};
  const missing: string[] = [];
  for (const name of [...REQUIRED_CAPABILITIES, ...OPTIONAL_CAPABILITIES]) {
    const value = answers[`capability:${name}`];
    if (typeof value === "boolean") {
      flags[name] = value;
    } else if ((REQUIRED_CAPABILITIES as readonly string[]).includes(name)) {
      missing.push(`capability:${name}`);
    }
  }
  if (missing.length > 0) {
    throw new Error(`answers.json must answer ${missing.join(", ")} (true or false): the suite assumes none.`);
  }
  return flags as unknown as TargetCapabilities;
}

export function legacyAdapterPath(path: string, adapterModule: string, kitDir = dirname(resolve(path))): string {
  const modulePath = realpathSync(resolve(dirname(path), adapterModule));
  const inside = relative(realpathSync(kitDir), modulePath);
  if (!inside || inside === ".." || inside.startsWith(`..${sep}`) || isAbsolute(inside)) {
    throw new Error("target.json adapterModule must be inside the kit directory.");
  }
  return modulePath;
}

export async function loadKitAdapter(path: string, env: NodeJS.ProcessEnv = process.env): Promise<TargetAdapter> {
  const target = resolveEnvRefs(loadKitTarget(path), env);
  if (target.adapterModule) {
    if (env[ALLOW_ADAPTER_MODULE_ENV] !== "1") {
      throw new Error(
        "target.json names an adapterModule, which is kit code that would produce observations. Run with --legacy-adapter-module to allow it during migration."
      );
    }
    const modulePath = legacyAdapterPath(path, target.adapterModule, env[KIT_DIR_ENV]);
    const module = (await import(pathToFileURL(modulePath).href)) as {
      default?: () => TargetAdapter | Promise<TargetAdapter>;
    };
    if (typeof module.default !== "function") {
      throw new Error("target.json adapterModule must default-export a function returning a TargetAdapter.");
    }
    return await module.default();
  }
  const roles: Role[] = [];
  if (target.discoveryUrl.authorizationServer) {
    roles.push("authorization-server");
  }
  if (target.discoveryUrl.resourceServer) {
    roles.push("resource-server");
  }
  const base = text(target.discoveryUrl.resourceServer) || text(target.discoveryUrl.authorizationServer);
  const ownerToken = target.credentials?.ownerToken as unknown as string | undefined;
  return httpTargetFromConfig({
    baseUrl: new URL(base).origin,
    roles,
    targetId: target.id,
    targetVersion: target.version,
    capabilities: readCapabilities(env),
    // No stream is declared: a case that needs one reads Not run. Streams come from the suite's fixtures, not the kit.
    streams: [],
    ...(ownerToken === undefined ? {} : { ownerToken }),
  });
}
